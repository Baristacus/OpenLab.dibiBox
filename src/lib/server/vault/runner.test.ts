import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPool } from './runner.ts';

const dir = mkdtempSync(join(tmpdir(), 'vault-runner-'));
const path = join(dir, 'test.db');
const other = join(dir, 'other.db');
const tables = [{ name: 'notes', columns: { body: 'TEXT' } }];
const endless = 'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r)';
let pool: ReturnType<typeof createPool>;
let auth: { token: string };

beforeAll(async () => {
	pool = createPool({ timeoutMs: 1500, memoryBytes: 300 * 1024 * 1024 });
	await pool.create(path, tables, 'alice', 'alice-pass1');
	await pool.create(other, tables, 'alice', 'alice-pass1');
	auth = { token: (await pool.call(path, 'login', 'alice', 'alice-pass1')).token };
});
afterAll(() => {
	pool.close();
	rmSync(dir, { recursive: true, force: true });
});

const count = async () => (await pool.call(path, 'run', auth, 'SELECT count(*) FROM notes')).rows[0][0];

describe('암호 DB 실행기', () => {
	test('첫 사용자와 함께 만들고, 실패하면 파일을 남기지 않는다', async () => {
		const bad = join(dir, 'bad.db');
		await expect(pool.create(bad, tables, 'bobby', 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
		expect(existsSync(bad)).toBe(false);
		await expect(pool.create(path, tables, 'bobby', 'bobby-pass2')).rejects.toMatchObject({ code: 'DATABASE_EXISTS' });
		expect(existsSync(path)).toBe(true);
	});

	test('별도 프로세스에서 쓰고 읽는다', async () => {
		await pool.call(path, 'run', auth, 'INSERT INTO notes (body) VALUES ($body)', { body: '메모' });
		expect((await pool.call(path, 'run', auth, 'SELECT body FROM notes')).rows).toEqual([['메모']]);
	});

	test('동시에 여러 번 써도 잠금 오류가 없다', async () => {
		const before = (await count()) as number;
		await Promise.all(
			Array.from({ length: 20 }, () => pool.call(path, 'run', auth, "INSERT INTO notes (body) VALUES ('x')"))
		);
		expect(await count()).toBe(before + 20);
	}, 15_000);

	test('오래 걸리는 조회 중에도 같은 DB와 다른 DB를 쓸 수 있고, 한도를 넘으면 끊는다', async () => {
		const before = (await count()) as number;
		let stopped = false;
		const slow = pool
			.call(path, 'run', auth, `${endless} SELECT count(*) FROM r`)
			.then(() => 'ok', (error) => error.code as string)
			.finally(() => (stopped = true));
		expect(await count()).toBe(before);
		await pool.call(path, 'run', auth, "INSERT INTO notes (body) VALUES ('y')");
		await pool.call(other, 'login', 'alice', 'alice-pass1');
		expect(stopped).toBe(false);
		expect(await slow).toBe('QUERY_TIMEOUT');
	}, 15_000);

	test('끊긴 쓰기는 하나도 남지 않는다', async () => {
		const before = await count();
		await expect(
			pool.call(path, 'run', auth, `${endless} INSERT INTO notes (body) SELECT 'x' FROM r LIMIT 100000000`)
		).rejects.toThrow();
		expect(await count()).toBe(before);
	}, 15_000);

	test('메모리를 많이 쓰면 끊고, 다음 요청은 정상이다', async () => {
		const before = await count();
		await expect(
			pool.call(path, 'run', auth, `${endless} SELECT randomblob(10000000) FROM r LIMIT 200`)
		).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
		expect(await count()).toBe(before);
	}, 15_000);

	test('파일을 바꾸는 동안에는 새 작업을 시작하지 않는다', async () => {
		let pending: Promise<unknown> | undefined;
		let done = false;
		await pool.exclusive(path, () => {
			pending = count().then(() => (done = true));
		});
		expect(done).toBe(false);
		await pending;
		await pool.idle();
	});
});
