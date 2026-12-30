import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, deleteDatabase, type DbRecord } from './databases.ts';
import { batch, exec, query } from './engine.ts';
import { closeSystemDb, systemDb } from './system.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-runner-'));
const previous = { dir: process.env.DIBIBOX_DATA_DIR, timeout: process.env.DIBIBOX_QUERY_TIMEOUT_MS };
const ENDLESS = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c) SELECT count(*) FROM c';
const statement = (sql: string) => ({ sql, params: {} });
let main: DbRecord;
let other: DbRecord;

beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	process.env.DIBIBOX_QUERY_TIMEOUT_MS = '1000';
	systemDb().run("INSERT INTO accounts VALUES ('1', 'tester', 'x', 0)");
	main = createDatabase({ id: '1', name: 'tester' }, 'main');
	other = createDatabase({ id: '1', name: 'tester' }, 'other');
	await exec(main, statement('CREATE TABLE t (v INTEGER)'));
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous.dir;
	if (previous.timeout === undefined) delete process.env.DIBIBOX_QUERY_TIMEOUT_MS;
	else process.env.DIBIBOX_QUERY_TIMEOUT_MS = previous.timeout;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

describe('query timeout', () => {
	test('stops endless queries while others keep running', async () => {
		// 한 데이터베이스에 끝나지 않는 조회를 실행기 수보다 많이 보낸다.
		const endless = Array.from({ length: 5 }, () => query(main, statement(ENDLESS)).catch((error) => error.code));
		let ticks = 0;
		const ticking = setInterval(() => ticks++, 50);
		const started = performance.now();
		expect((await query(other, statement('SELECT 1'))).rows).toEqual([[1]]);
		expect(performance.now() - started).toBeLessThan(900);
		expect(await Promise.all(endless)).toEqual(Array(5).fill('QUERY_TIMEOUT'));
		clearInterval(ticking);
		// 서버의 주 실행 흐름은 막히지 않았다.
		expect(ticks).toBeGreaterThan(20);
		expect((await query(main, statement('SELECT 2'))).rows).toEqual([[2]]);
	}, 15_000);

	test('rolls back a write that runs too long', async () => {
		const slow = batch(main, [
			statement('INSERT INTO t VALUES (1)'),
			statement(`INSERT INTO t ${ENDLESS}`)
		]);
		await expect(slow).rejects.toMatchObject({ code: 'QUERY_TIMEOUT' });
		expect((await query(main, statement('SELECT count(*) FROM t'))).rows).toEqual([[0]]);
		await exec(main, statement('INSERT INTO t VALUES (3)'));
	}, 15_000);

	test('waits for running SQL before deleting', async () => {
		const running = query(other, statement(ENDLESS)).catch((error) => error.code);
		await deleteDatabase('1', 'other');
		expect(await running).toBe('QUERY_TIMEOUT');
	}, 15_000);
});
