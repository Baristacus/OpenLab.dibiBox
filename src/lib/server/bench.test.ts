import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { estimateUsers, DEFAULT_ASSUMPTION } from '../bench.ts';
import { createFirstAccount } from './auth/index.ts';
import { createBackup } from './backup.ts';
import { benchHistory, benchStatus, startBenchmark } from './bench.ts';
import { listDatabases } from './db/databases.ts';
import { systemDb } from './db/system.ts';

let dir: string;
let previous: string | undefined;

beforeAll(() => {
	previous = process.env.DIBIBOX_DATA_DIR;
	dir = process.env.DIBIBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'dibibox-bench-'));
});
afterAll(() => {
	if (previous === undefined) delete process.env.DIBIBOX_DATA_DIR;
	else process.env.DIBIBOX_DATA_DIR = previous;
	rmSync(dir, { recursive: true, force: true });
});

test('measures through the API and leaves nothing behind', async () => {
	const account = await createFirstAccount('tester', 'probe-only-pass-1');
	const running = startBenchmark(account, 0.3);
	expect(benchStatus().running).toBe(true);
	expect(listDatabases(account.id)).toEqual([]);
	// 측정 중에는 백업도, 또 다른 측정도 받지 않는다.
	await expect(createBackup()).rejects.toMatchObject({ code: 'BACKUP_BUSY' });
	expect(() => startBenchmark(account)).toThrow('진행 중');

	const result = (await running)!;
	expect(result.measures.map((m) => m.id)).toEqual(['read', 'write', 'mixed']);
	for (const measure of result.measures) {
		expect(measure.failed).toBe(0);
		expect(measure.perSecond).toBeGreaterThan(0);
	}
	expect(benchStatus()).toMatchObject({ running: false, done: 3, error: '' });
	expect(benchHistory()).toEqual([result]);
	expect(systemDb().query('SELECT count(*) AS n FROM databases').get()).toEqual({ n: 0 });
	expect(systemDb().query('SELECT count(*) AS n FROM api_keys').get()).toEqual({ n: 0 });
	expect(readdirSync(join(dir, 'tester'))).toEqual([]);
}, 20_000);

test('turns a rate into a rough number of users', () => {
	const result = { at: 0, seconds: 1, concurrency: 1, cpu: '', cores: 1, measures: [{ id: 'mixed' as const, perSecond: 3000, median: 1, p99: 2, failed: 0 }] };
	expect(estimateUsers(result, DEFAULT_ASSUMPTION)).toBe(1800);
	expect(estimateUsers(result, { interval: 10, queries: 5, ratio: 10 })).toBe(600);
	expect(estimateUsers(result, { interval: 0, queries: 5, ratio: 10 })).toBe(0);
});
