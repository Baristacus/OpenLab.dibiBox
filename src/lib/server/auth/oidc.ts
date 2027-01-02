import { createHash } from 'node:crypto';
import { AppError } from '../errors.ts';
import { systemDb } from '../db/system.ts';
import { randomToken } from '../keys/index.ts';
import { seal, unseal } from '../secrets.ts';
import type { Account } from './index.ts';

/*
 * 외부 OIDC 제공자(Pocket ID 등)로 관리 화면에 로그인한다. 인가 코드 방식에 PKCE를 쓴다.
 * 설정 화면에서 로그인에 한 번 성공한 사용자(issuer와 sub)만 그 계정으로 들어온다. 이메일로 짝짓지 않는다.
 */

const FLOW_MS = 10 * 60 * 1000;
const MAX_FLOWS = 100;

export interface Client {
	issuer: string;
	clientId: string;
	clientSecret: string;
}

interface Flow {
	client: Client;
	nonce: string;
	verifier: string;
	redirectUri: string;
	/** 설정에서 연결하는 중이면 그 계정, 로그인이면 null */
	linking: string | null;
	next: string;
	expires: number;
}

const flows = new Map<string, Flow>();

export const redirectUri = (url: URL) => `${url.origin}/login/oidc/callback`;

const failed = (message: string) => new AppError(400, 'OIDC_FAILED', message);

/** 비밀값과 토큰이 오가므로 같은 기기가 아니면 HTTPS만 받는다. */
function secureUrl(value: unknown, what: string) {
	const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : null;
	const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (!url || !(url.protocol === 'https:' || (local && url.protocol === 'http:')))
		throw failed(`${what}는 HTTPS 주소여야 합니다.`);
	return url.href;
}

const trimIssuer = (issuer: string) => issuer.trim().replace(/\/\.well-known\/openid-configuration$/, '').replace(/\/+$/, '');

async function request(url: string, init?: RequestInit) {
	const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
	if (!response) throw failed('OIDC 서버에 연결하지 못했습니다. 주소를 확인하세요.');
	const body = await response.json().catch(() => null);
	return { ok: response.ok, body: body as Record<string, unknown> | null };
}

async function discover(issuer: string) {
	const { ok, body } = await request(secureUrl(`${issuer}/.well-known/openid-configuration`, 'Issuer URL'));
	if (!ok || !body || typeof body.issuer !== 'string' || trimIssuer(body.issuer) !== issuer)
		throw failed('OIDC 설정을 읽지 못했습니다. Issuer URL을 확인하세요.');
	return {
		issuer: body.issuer,
		authorization: secureUrl(body.authorization_endpoint, '인증 주소'),
		token: secureUrl(body.token_endpoint, '토큰 주소'),
		authMethods: Array.isArray(body.token_endpoint_auth_methods_supported)
			? body.token_endpoint_auth_methods_supported
			: ['client_secret_basic']
	};
}

export function getLink(accountId: string) {
	return systemDb()
		.query('SELECT issuer, client_id, user_name, created_at, last_used_at FROM oidc_links WHERE account_id = $accountId')
		.get({ accountId }) as
		| { issuer: string; client_id: string; user_name: string; created_at: number; last_used_at: number | null }
		| null;
}

export const hasLink = () => systemDb().query('SELECT 1 FROM oidc_links LIMIT 1').get() !== null;

export function removeLink(accountId: string) {
	systemDb().query('DELETE FROM oidc_links WHERE account_id = $accountId').run({ accountId });
}

/** 제공자에게 보낼 주소와, 이 브라우저의 쿠키에 담을 state를 만든다. */
async function start(url: URL, client: Client, linking: string | null, next: string) {
	const provider = await discover(client.issuer);
	const now = Date.now();
	for (const [key, flow] of flows) if (flow.expires < now) flows.delete(key);
	// 로그인하지 않은 요청도 만들 수 있으므로 오래된 것부터 버린다.
	while (flows.size >= MAX_FLOWS) flows.delete(flows.keys().next().value!);
	const state = randomToken();
	const flow = { client, nonce: randomToken(), verifier: randomToken(), redirectUri: redirectUri(url), linking, next, expires: now + FLOW_MS };
	flows.set(state, flow);
	const target = new URL(provider.authorization);
	for (const [key, value] of Object.entries({
		response_type: 'code',
		client_id: client.clientId,
		redirect_uri: flow.redirectUri,
		scope: 'openid profile email',
		state,
		nonce: flow.nonce,
		code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
		code_challenge_method: 'S256'
	}))
		target.searchParams.set(key, value);
	return { location: target.href, state };
}

export async function startLink(account: Account, url: URL, input: Client) {
	const client = { issuer: trimIssuer(input.issuer), clientId: input.clientId.trim(), clientSecret: input.clientSecret.trim() };
	if (!client.issuer || !client.clientId || !client.clientSecret) throw failed('Issuer URL, Client ID, Client Secret을 모두 입력하세요.');
	return start(url, client, account.id, '');
}

export async function startLogin(url: URL, next: string) {
	const row = systemDb().query('SELECT issuer, client_id, client_secret FROM oidc_links LIMIT 1').get() as
		| { issuer: string; client_id: string; client_secret: string }
		| null;
	if (!row) throw failed('OIDC 로그인이 연결되어 있지 않습니다.');
	return start(url, { issuer: trimIssuer(row.issuer), clientId: row.client_id, clientSecret: unseal(row.client_secret) }, null, next);
}

/*
 * ID 토큰은 브라우저를 거치지 않고 토큰 주소에서 TLS로 직접 받으므로,
 * 서명 대신 발급자를 TLS로 확인하고 내용만 검사한다(OpenID Connect Core 3.1.3.7).
 */
function claims(idToken: unknown) {
	try {
		return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
	} catch {
		throw failed('OIDC 서버의 응답을 읽지 못했습니다.');
	}
}

/** 돌아온 요청을 확인한다. state는 주소와 이 브라우저의 쿠키가 같아야 하고 한 번만 쓴다. */
export async function finish(url: URL, cookie: string | undefined) {
	const state = url.searchParams.get('state') ?? '';
	const flow = state && state === cookie ? flows.get(state) : undefined;
	if (!flow) throw failed('로그인 요청이 만료되었습니다. 다시 시도하세요.');
	flows.delete(state);
	const code = url.searchParams.get('code');
	if (flow.expires < Date.now() || !code) throw failed('OIDC 로그인이 취소되었거나 만료되었습니다.');

	const { client } = flow;
	const provider = await discover(client.issuer);
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		code,
		redirect_uri: flow.redirectUri,
		code_verifier: flow.verifier
	});
	const headers: Record<string, string> = { accept: 'application/json' };
	if (provider.authMethods.includes('client_secret_basic')) {
		const encode = (value: string) => encodeURIComponent(value);
		headers.authorization = `Basic ${Buffer.from(`${encode(client.clientId)}:${encode(client.clientSecret)}`).toString('base64')}`;
	} else {
		body.set('client_id', client.clientId);
		body.set('client_secret', client.clientSecret);
	}
	const answer = await request(provider.token, { method: 'POST', headers, body });
	if (!answer.ok || !answer.body) throw failed('OIDC 서버가 로그인을 거절했습니다. Client ID와 Client Secret을 확인하세요.');

	const token = claims(answer.body.id_token);
	const audience = [token.aud].flat();
	if (
		token.iss !== provider.issuer ||
		!audience.includes(client.clientId) ||
		(audience.length > 1 && token.azp !== client.clientId) ||
		typeof token.exp !== 'number' ||
		token.exp * 1000 < Date.now() ||
		token.nonce !== flow.nonce ||
		typeof token.sub !== 'string' ||
		!token.sub
	)
		throw failed('OIDC 서버의 응답이 요청과 맞지 않습니다.');

	const db = systemDb();
	if (flow.linking) {
		const userName = String(token.preferred_username || token.email || token.name || token.sub);
		db.query(
			`INSERT OR REPLACE INTO oidc_links (account_id, issuer, client_id, client_secret, subject, user_name, created_at)
			 VALUES ($accountId, $issuer, $clientId, $secret, $subject, $userName, $now)`
		).run({
			accountId: flow.linking,
			issuer: provider.issuer,
			clientId: client.clientId,
			secret: seal(client.clientSecret),
			subject: token.sub,
			userName,
			now: Date.now()
		});
		return { linked: true as const };
	}
	const account = db
		.query(
			`SELECT a.id, a.name FROM oidc_links l JOIN accounts a ON a.id = l.account_id
			 WHERE l.issuer = $issuer AND l.subject = $subject AND l.client_id = $clientId`
		)
		.get({ issuer: provider.issuer, subject: token.sub, clientId: client.clientId }) as Account | null;
	if (!account) throw new AppError(403, 'OIDC_UNKNOWN_USER', '연결된 사용자가 아닙니다.');
	db.query('UPDATE oidc_links SET last_used_at = $now WHERE account_id = $id').run({ now: Date.now(), id: account.id });
	return { linked: false as const, account, next: flow.next };
}

/** 지금 진행 중인 요청이 설정에서 연결하는 것인지 본다. 실패했을 때 돌아갈 곳을 정한다. */
export const isLinking = (state: string) => !!flows.get(state)?.linking;
