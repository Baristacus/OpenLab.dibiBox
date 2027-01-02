import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { createFirstAccount, type Account } from './index.ts';
import { finish, getLink, hasLink, removeLink, startLink, startLogin } from './oidc.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-oidc-'));
const url = new URL('https://db.example.com/settings');
let account: Account;
let issuer: string;
let server: ReturnType<typeof Bun.serve>;
/** 가짜 제공자가 돌려줄 사용자와, 토큰에서 바꿔 볼 값 */
let subject = 'user-1';
let override: Record<string, unknown> = {};
const codes = new Map<string, URLSearchParams>();

beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === '/.well-known/openid-configuration')
				return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` });
			const body = new URLSearchParams(await request.text());
			const asked = codes.get(body.get('code') ?? '');
			const challenge = createHash('sha256').update(body.get('code_verifier') ?? '').digest('base64url');
			const auth = `Basic ${Buffer.from('box:s3cret').toString('base64')}`;
			if (!asked || challenge !== asked.get('code_challenge') || request.headers.get('authorization') !== auth)
				return Response.json({ error: 'invalid_grant' }, { status: 400 });
			const token = { iss: issuer, aud: 'box', sub: subject, nonce: asked.get('nonce'), exp: Date.now() / 1000 + 60, preferred_username: 'me', ...override };
			return Response.json({ id_token: `x.${Buffer.from(JSON.stringify(token)).toString('base64url')}.x` });
		}
	});
	issuer = `http://127.0.0.1:${server.port}`;
	account = await createFirstAccount('owner', 'password-1234');
});

afterAll(() => {
	server.stop(true);
	closeSystemDb();
	delete process.env.DIBIBOX_DATA_DIR;
	rmSync(dir, { recursive: true, force: true });
});

/** 제공자에서 로그인하고 돌아온 주소 */
function back(started: { location: string; state: string }) {
	const code = crypto.randomUUID();
	codes.set(code, new URL(started.location).searchParams);
	return new URL(`https://db.example.com/login/oidc/callback?code=${code}&state=${started.state}`);
}

const client = () => ({ issuer: `${issuer}/.well-known/openid-configuration`, clientId: 'box', clientSecret: 's3cret' });

async function login() {
	const started = await startLogin(url, '/databases');
	return finish(back(started), started.state);
}

describe('oidc', () => {
	test('연결에 성공해야 저장하고, 비밀값은 암호화한다', async () => {
		const wrong = await startLink(account, url, { ...client(), clientSecret: 'nope' });
		expect(finish(back(wrong), wrong.state)).rejects.toThrow('거절');
		await Bun.sleep(20);
		expect(hasLink()).toBe(false);

		const started = await startLink(account, url, client());
		expect(new URL(started.location).searchParams.get('redirect_uri')).toBe('https://db.example.com/login/oidc/callback');
		expect(await finish(back(started), started.state)).toEqual({ linked: true });
		expect(getLink(account.id)?.user_name).toBe('me');
		const row = systemDb().query('SELECT client_secret FROM oidc_links').get() as { client_secret: string };
		expect(row.client_secret).not.toContain('s3cret');
	});

	test('연결한 사용자만 로그인한다', async () => {
		expect(await login()).toEqual({ linked: false, account, next: '/databases' });
		subject = 'someone-else';
		expect(login()).rejects.toThrow('연결된 사용자가 아닙니다');
		await Bun.sleep(20);
		subject = 'user-1';
	});

	test('state는 쿠키와 같아야 하고 한 번만 쓴다', async () => {
		const started = await startLogin(url, '/databases');
		expect(finish(back(started), 'other')).rejects.toThrow('만료');
		await finish(back(started), started.state);
		expect(finish(back(started), started.state)).rejects.toThrow('만료');
	});

	test.each([{ aud: 'other' }, { nonce: 'other' }, { iss: 'https://evil.example.com' }, { exp: 1 }])('토큰 내용이 다르면 거절한다: %o', async (bad) => {
		override = bad;
		await expect(login()).rejects.toThrow('맞지 않습니다');
		override = {};
	});

	test('HTTPS가 아닌 다른 기기의 주소는 받지 않는다', async () => {
		await expect(startLink(account, url, { ...client(), issuer: 'http://id.example.com' })).rejects.toThrow('HTTPS');
	});

	test('해제하면 로그인할 수 없다', async () => {
		removeLink(account.id);
		await expect(startLogin(url, '/databases')).rejects.toThrow('연결되어 있지 않습니다');
	});
});
