/* 관리 화면의 인증 관문(hooks.server.ts)과 로그인 시도 제한. 여기가 깨지면 화면이 로그인 없이 열린다. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handle } from '../../hooks.server.ts';
import { createFirstAccount, endSession, startSession, verifyLogin, type Account } from './auth/index.ts';
import { closeSystemDb } from './db/system.ts';

let dir: string;
let previous: string | undefined;
let account: Account;

beforeAll(async () => {
	previous = process.env.DIBIBOX_DATA_DIR;
	dir = process.env.DIBIBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'dibibox-access-'));
	account = await createFirstAccount('tester', 'probe-only-pass-1');
});
afterAll(() => {
	if (previous === undefined) delete process.env.DIBIBOX_DATA_DIR;
	else process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

const jar = new Map<string, string>();
const cookies = {
	get: (name: string) => jar.get(name),
	set: (name: string, value: string) => void jar.set(name, value),
	delete: (name: string) => void jar.delete(name)
} as never;

/** 화면까지 갔으면 200, 로그인으로 돌려보냈으면 그 주소 */
async function visit(route: string, path: string, method = 'GET') {
	const url = new URL(path, 'http://localhost:30100');
	const event = {
		url,
		route: { id: route },
		cookies,
		locals: {},
		request: new Request(url, {
			method,
			headers: { host: url.host, origin: url.origin, ...(method === 'POST' && { 'content-length': '0' }) }
		})
	};
	try {
		const response = await handle({ event, resolve: async () => new Response('page') } as never);
		return response.status;
	} catch (redirect) {
		return (redirect as { location: string }).location;
	}
}

const pages = [
	['/(admin)/databases', '/databases'],
	['/(admin)/databases/[name]', '/databases/main'],
	['/(admin)/storage/[name]', '/storage/photos'],
	['/(admin)/settings', '/settings'],
	['/(admin)/settings/backups/[name]', '/settings/backups/a.tar.gz'],
	['/(admin)/settings/register', '/settings/register'],
	['/(admin)/databases/[name]/keys', '/databases/main/keys'],
	['/(admin)/databases/[name]/schema', '/databases/main/schema'],
	['/(admin)/storage/[name]/keys', '/storage/photos/keys']
] as const;

test('admin pages and their actions need a session', async () => {
	for (const [route, path] of pages)
		for (const method of ['GET', 'POST']) expect(await visit(route, path, method)).toBe('/login');
	expect(await visit('/oauth/authorize', '/oauth/authorize?client_id=x')).toBe('/login?next=%2Foauth%2Fauthorize%3Fclient_id%3Dx');
	expect(await visit('/(admin)/login', '/login')).toBe(200);
	// 지어낸 쿠키로는 들어가지 못한다.
	jar.set('dibibox_session', 'made-up');
	expect(await visit('/(admin)/settings', '/settings')).toBe('/login');

	jar.clear();
	startSession(cookies, account.id, false);
	for (const [route, path] of pages) expect(await visit(route, path)).toBe(200);

	// 로그아웃한 세션은 다시 쓰지 못한다.
	const token = jar.get('dibibox_session')!;
	endSession(cookies);
	jar.set('dibibox_session', token);
	expect(await visit('/(admin)/settings', '/settings')).toBe('/login');
});

test('five wrong passwords lock that address only, even for the right password', async () => {
	const wrong = () => verifyLogin('tester', 'wrong-password', '203.0.113.9');
	for (let i = 0; i < 5; i++) await expect(wrong()).rejects.toMatchObject({ status: 401 });
	await expect(wrong()).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS', status: 429 });
	await expect(verifyLogin('tester', 'probe-only-pass-1', '203.0.113.9')).rejects.toMatchObject({ status: 429 });
	expect(await verifyLogin('tester', 'probe-only-pass-1', '203.0.113.10')).toEqual(account);
});

test('wrong guesses sent at the same time are counted too', async () => {
	const results = await Promise.allSettled(Array.from({ length: 8 }, () => verifyLogin('tester', 'wrong-password', '203.0.113.11')));
	const statuses = results.map((r) => (r as PromiseRejectedResult).reason.status).sort();
	expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
});
