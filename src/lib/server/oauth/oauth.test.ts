import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from '../api/app.ts';
import { createDatabase } from '../db/databases.ts';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { isCrossSiteForm } from '../origin.ts';
import { readAuthorization } from './authorize.ts';
import { getClient, isAllowedRedirect, isPublicAddress, matchesRedirect } from './clients.ts';
import { handleOAuth } from './http.ts';
import { issueCode, listGrants, revokeGrant } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-oauth-'));
const previous = process.env.DIBIBOX_DATA_DIR;
const origin = 'http://localhost';
const resource = `${origin}/api/tester/main/mcp`;
const redirectUri = 'http://127.0.0.1:5555/callback';
const verifier = 'v'.repeat(64);
const codeChallenge = new Bun.CryptoHasher('sha256').update(verifier).digest('base64url');
const account = { id: '1', name: 'tester' };
let main: ReturnType<typeof createDatabase>;
let clientId = '';

// 다른 테스트 파일과 데이터 폴더를 나눠 쓰지 않도록 여기서 바꾸고 끝나면 되돌린다.
beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts (id, name, password_hash, created_at) VALUES ('1', 'tester', 'x', 0)");
	main = createDatabase(account, 'main');
	createDatabase(account, 'second');
	const registered = await post('/oauth/register', JSON.stringify({ client_name: 'CLI', redirect_uris: [redirectUri] }));
	expect(registered.status).toBe(201);
	clientId = registered.body.client_id;
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

async function oauth(path: string, init?: RequestInit) {
	const request = new Request(origin + path, init);
	const response = await handleOAuth(request, new URL(request.url));
	return { status: response?.status, body: response ? await response.json() : null };
}
const post = (path: string, body: string) => oauth(path, { method: 'POST', body });
const token = (params: Record<string, string>) => post('/oauth/token', new URLSearchParams(params).toString());
const newCode = (permission: 'ro' | 'rw') =>
	issueCode({ databaseId: main.id, clientId, clientName: 'CLI', redirectUri, codeChallenge, permission });
const exchange = (code: string, extra: Record<string, string> = {}) =>
	token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirectUri, code_verifier: verifier, resource, ...extra });

async function tools(accessToken: string, database = 'main') {
	const response = await app.handle(
		new Request(`${origin}/api/tester/${database}/mcp`, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${accessToken}`,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream'
			},
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
		})
	);
	const body = await response.json();
	return {
		status: response.status,
		challenge: response.headers.get('www-authenticate'),
		names: body.result?.tools.map((t: { name: string }) => t.name) as string[] | undefined
	};
}

const authorizeUrl = (values: Record<string, string> = {}) => {
	const url = new URL(`${origin}/oauth/authorize`);
	const params = {
		response_type: 'code',
		client_id: clientId,
		redirect_uri: redirectUri,
		code_challenge: codeChallenge,
		code_challenge_method: 'S256',
		resource,
		state: 'abc',
		...values
	};
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	return url;
};

describe('OAuth', () => {
	test('a client can discover the server from a 401', async () => {
		const denied = await tools('nope');
		expect(denied.status).toBe(401);
		expect(denied.challenge).toContain(`resource_metadata="${origin}/.well-known/oauth-protected-resource/api/tester/main/mcp"`);
		const metadata = await oauth('/.well-known/oauth-protected-resource/api/tester/main/mcp');
		expect(metadata.body).toMatchObject({ resource, authorization_servers: [origin] });
		const server = await oauth('/.well-known/oauth-authorization-server');
		expect(server.body).toMatchObject({ issuer: origin, code_challenge_methods_supported: ['S256'] });
	});

	test('the consent request is checked', async () => {
		const good = await readAuthorization(authorizeUrl({ redirect_uri: 'http://127.0.0.1:9999/callback' }), account);
		expect(good.ok).toBe(true);
		if (good.ok) expect(new URL(good.back({ code: 'c' })).searchParams.get('iss')).toBe(origin);
		// 믿을 수 없는 주소로는 돌려보내지 않고 바로 오류다.
		await expect(readAuthorization(authorizeUrl({ redirect_uri: 'https://evil.example/cb' }), account)).rejects.toThrow();
		await expect(readAuthorization(authorizeUrl({ client_id: 'dbc_none' }), account)).rejects.toThrow();
		const cases: Record<string, string>[] = [
			{ code_challenge_method: 'plain' },
			{ response_type: 'token' },
			{ resource: `${origin}/api/other/main/mcp` },
			{ resource: `${origin}/api/tester/missing/mcp` },
			{ resource: 'https://elsewhere.example/api/tester/main/mcp' }
		];
		for (const values of cases) {
			const result = await readAuthorization(authorizeUrl(values), account);
			expect([values, result.ok]).toEqual([values, false]);
			if (!result.ok) expect(new URL(result.location).searchParams.get('state')).toBe('abc');
		}
	});

	test('code exchange needs the PKCE verifier and works once', async () => {
		const code = newCode('ro');
		expect((await exchange(code, { code_verifier: 'w'.repeat(64) })).body.error).toBe('invalid_grant');
		expect((await exchange(code, { resource: `${origin}/api/tester/second/mcp` })).body.error).toBe('invalid_target');
		const tokens = (await exchange(code)).body;
		expect(tokens).toMatchObject({ token_type: 'Bearer', scope: 'read' });
		expect((await tools(tokens.access_token)).names).toEqual(['read_guide', 'list_tables', 'describe_table', 'query']);
		expect((await tools(tokens.access_token, 'second')).status).toBe(401);
		// 갱신 토큰으로는 접속할 수 없고, OAuth 토큰은 HTTP API에서 받지 않는다.
		expect((await tools(tokens.refresh_token)).status).toBe(401);
		const http = await app.handle(
			new Request(`${origin}/api/tester/main/schema`, { headers: { authorization: `Bearer ${tokens.access_token}` } })
		);
		expect(http.status).toBe(401);
		// 코드를 다시 쓰면 연결이 끊긴다.
		expect((await exchange(code)).body.error).toBe('invalid_grant');
		expect((await tools(tokens.access_token)).status).toBe(401);
	});

	test('refresh tokens rotate and reuse drops the connection', async () => {
		const first = (await exchange(newCode('rw'))).body;
		expect((await tools(first.access_token)).names).toContain('execute');
		const refresh = (value: string, client = clientId) =>
			token({ grant_type: 'refresh_token', refresh_token: value, client_id: client });
		expect((await refresh(first.refresh_token, 'dbc_other')).status).toBe(400);
		const second = (await refresh(first.refresh_token)).body;
		expect((await tools(second.access_token)).status).toBe(200);
		expect((await refresh(first.refresh_token)).body.error).toBe('invalid_grant');
		expect((await tools(second.access_token)).status).toBe(401);
		expect((await refresh(second.refresh_token)).status).toBe(400);
	});

	test('a connection can be removed and tokens are stored hashed', async () => {
		const tokens = (await exchange(newCode('ro'))).body;
		const stored = JSON.stringify(systemDb().query('SELECT * FROM oauth_tokens').all());
		expect(stored.includes(tokens.access_token)).toBe(false);
		expect(listGrants(main.id)).toHaveLength(1);
		revokeGrant(main.id, listGrants(main.id)[0].id);
		expect((await tools(tokens.access_token)).status).toBe(401);
		expect(listGrants(main.id)).toHaveLength(0);
	});

	test('client metadata documents are validated', async () => {
		const id = 'https://app.example.com/client.json';
		const document = { client_id: id, client_name: 'Web', redirect_uris: ['https://app.example.com/cb'] };
		await expect(getClient(id, async () => ({ ...document, client_id: `${id}x` }))).rejects.toThrow();
		await expect(getClient('https://app.example.com', async () => document)).rejects.toThrow();
		expect(await getClient(id, async () => document)).toMatchObject({ name: 'Web' });
		await expect(getClient('https://127.0.0.1/client.json')).rejects.toThrow('내부망');
		for (const address of ['10.0.0.1', '192.168.1.2', '127.0.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1'])
			expect([address, isPublicAddress(address)]).toEqual([address, false]);
		expect(isPublicAddress('93.184.216.34')).toBe(true);
	});

	test('redirect addresses', () => {
		for (const uri of ['https://a.example/cb', 'http://localhost:1/cb', 'http://[::1]/cb', 'cursor://anysphere/cb'])
			expect([uri, isAllowedRedirect(uri)]).toEqual([uri, true]);
		for (const uri of ['http://a.example/cb', 'javascript:alert(1)', 'data:text/html,x', 'https://a.example/cb#f', 'nope'])
			expect([uri, isAllowedRedirect(uri)]).toEqual([uri, false]);
		expect(matchesRedirect(['https://a.example/cb'], 'https://a.example:444/cb')).toBe(false);
		expect(matchesRedirect(['http://localhost/cb'], 'http://127.0.0.1/cb')).toBe(false);
	});

	test('cross-site form posts are still refused', () => {
		const make = (headers: Record<string, string>) => new Request(`${origin}/x`, { method: 'POST', headers });
		const form = { 'content-type': 'application/x-www-form-urlencoded' };
		expect(isCrossSiteForm(make(form), origin)).toBe(true);
		expect(isCrossSiteForm(make({ ...form, origin: 'https://evil.example' }), origin)).toBe(true);
		expect(isCrossSiteForm(make({ ...form, origin }), origin)).toBe(false);
		expect(isCrossSiteForm(make({ 'content-type': 'application/json' }), origin)).toBe(false);
	});
});

test('/api는 키로만 확인하므로 본문 없는 요청도 출처 검사를 하지 않는다', () => {
	for (const method of ['POST', 'DELETE']) {
		expect(isCrossSiteForm(new Request(`${origin}/api/me/db/auth/logout`, { method }), origin)).toBe(false);
		expect(isCrossSiteForm(new Request(`${origin}/apix`, { method }), origin)).toBe(true);
		expect(isCrossSiteForm(new Request(`${origin}/api/../databases`, { method }), origin)).toBe(true);
	}
});
