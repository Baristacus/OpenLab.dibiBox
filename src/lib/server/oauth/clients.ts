import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { AppError } from '../errors.ts';
import { systemDb } from '../db/system.ts';
import { randomToken } from '../keys/index.ts';

export interface Client {
	id: string;
	name: string;
	redirectUris: string[];
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const UNSAFE_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:']);
const MAX_CLIENTS = 500;

const invalidClient = (message: string) => new AppError(400, 'invalid_client', message);

function parseUrl(value: string) {
	try {
		return new URL(value);
	} catch {
		return null;
	}
}

export const isLoopback = (uri: string) => LOOPBACK.has(parseUrl(uri)?.hostname ?? '');

/** https, 내 컴퓨터(loopback)의 http, 앱 전용 주소(cursor:// 같은 것)만 받는다. */
export function isAllowedRedirect(uri: unknown): uri is string {
	if (typeof uri !== 'string' || uri.length > 2000) return false;
	const url = parseUrl(uri);
	if (!url || url.hash || url.username || url.password) return false;
	if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
	return !UNSAFE_SCHEMES.has(url.protocol);
}

/** 등록한 주소와 글자까지 같아야 한다. 내 컴퓨터 주소는 앱이 매번 다른 포트를 쓰므로 포트만 눈감는다. */
export function matchesRedirect(registered: string[], requested: string) {
	if (!isAllowedRedirect(requested)) return false;
	const want = new URL(requested);
	return registered.some((uri) => {
		if (uri === requested) return true;
		const have = new URL(uri);
		if (want.protocol !== 'http:' || have.protocol !== 'http:') return false;
		return have.hostname === want.hostname && have.pathname === want.pathname && have.search === want.search;
	});
}

/** 앱이 스스로 등록한다(Dynamic Client Registration). */
export function registerClient(body: unknown) {
	const input = (body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
	const uris = input.redirect_uris;
	if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(isAllowedRedirect))
		throw new AppError(400, 'invalid_redirect_uri', 'redirect_uris가 없거나 쓸 수 없는 주소입니다.');
	const name = (typeof input.client_name === 'string' && input.client_name.trim().slice(0, 100)) || '이름 없는 앱';

	const db = systemDb();
	const count = () => (db.query('SELECT count(*) AS total FROM oauth_clients').get() as { total: number }).total;
	if (count() >= MAX_CLIENTS) {
		// 허용받은 적 없는 오래된 등록만 지운다.
		db.query(
			`DELETE FROM oauth_clients WHERE created_at < $before
			 AND id NOT IN (SELECT client_id FROM oauth_grants)`
		).run({ before: Date.now() - 24 * 60 * 60 * 1000 });
		if (count() >= MAX_CLIENTS) throw new AppError(429, 'temporarily_unavailable', '등록된 앱이 너무 많습니다.');
	}
	const id = `dbc_${randomToken()}`;
	db.query('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES ($id, $name, $uris, $now)').run({
		id,
		name,
		uris: JSON.stringify(uris),
		now: Date.now()
	});
	return { id, name, redirectUris: uris };
}

const blockedV4 = new BlockList();
for (const [net, bits] of [
	['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
	['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const)
	blockedV4.addSubnet(net, bits, 'ipv4');
const blockedV6 = new BlockList();
for (const [net, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const)
	blockedV6.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string) {
	if (isIP(address) === 4) return !blockedV4.check(address, 'ipv4');
	return isIP(address) === 6 && !address.toLowerCase().startsWith('::ffff:') && !blockedV6.check(address, 'ipv6');
}

/**
 * client_id가 https 주소인 앱(Client ID Metadata Document)의 정보를 읽어 온다.
 * 남이 정한 주소로 서버가 요청하는 것이라 내부망 주소, 리디렉션, 큰 응답은 거절한다.
 */
async function fetchMetadata(clientId: string): Promise<unknown> {
	const url = new URL(clientId);
	const host = url.hostname.replace(/^\[|\]$/g, '');
	const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
	if (!addresses.length || !addresses.every(isPublicAddress)) throw invalidClient('내부망 주소의 앱 정보는 읽지 않습니다.');
	const response = await fetch(url, {
		redirect: 'error',
		signal: AbortSignal.timeout(5000),
		headers: { accept: 'application/json' }
	});
	if (!response.ok || !response.body) throw invalidClient('앱 정보를 읽지 못했습니다.');
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.length;
		if (size > 64 * 1024) throw invalidClient('앱 정보가 너무 큽니다.');
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString());
}

const cache = new Map<string, { client: Client; until: number }>();

export async function getClient(clientId: string, load = fetchMetadata): Promise<Client> {
	if (!clientId.startsWith('https://')) {
		const row = systemDb().query('SELECT * FROM oauth_clients WHERE id = $id').get({ id: clientId }) as
			| { id: string; name: string; redirect_uris: string }
			| null;
		if (!row) throw invalidClient('등록되지 않은 앱입니다.');
		return { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) };
	}
	const hit = cache.get(clientId);
	if (hit && hit.until > Date.now()) return hit.client;
	if (clientId.length > 2000 || (parseUrl(clientId)?.pathname ?? '/') === '/')
		throw invalidClient('client_id 주소가 올바르지 않습니다.');

	let document: { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown };
	try {
		document = (await load(clientId)) as typeof document;
	} catch (error) {
		if (error instanceof AppError) throw error;
		throw invalidClient('앱 정보를 읽지 못했습니다.');
	}
	const { client_id, client_name, redirect_uris } = document ?? {};
	if (client_id !== clientId || typeof client_name !== 'string' || !Array.isArray(redirect_uris))
		throw invalidClient('앱 정보의 형식이 올바르지 않습니다.');
	const redirectUris = redirect_uris.filter(isAllowedRedirect);
	if (!redirectUris.length) throw invalidClient('쓸 수 있는 redirect_uri가 없습니다.');
	const client = { id: clientId, name: client_name.slice(0, 100), redirectUris };
	if (cache.size > 100) cache.clear();
	cache.set(clientId, { client, until: Date.now() + 5 * 60 * 1000 });
	return client;
}
