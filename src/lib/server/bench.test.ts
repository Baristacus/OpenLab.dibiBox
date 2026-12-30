import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { benchReport, checkCondition, estimateUsers, DEFAULT_ASSUMPTION, verdict, type ConditionResult } from '../bench.ts';
import { createFirstAccount } from './auth/index.ts';
import { createBackup } from './backup.ts';
import { benchHistory, benchStatus, clearBenchmarks, conditionHistory, startBenchmark, startCondition } from './bench.ts';
import { listDatabases } from './db/databases.ts';
import { closeSystemDb, systemDb } from './db/system.ts';

let dir: string;
let previous: string | undefined;

beforeAll(() => {
	previous = process.env.DIBIBOX_DATA_DIR;
	dir = process.env.DIBIBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'dibibox-bench-'));
});
afterAll(() => {
	if (previous === undefined) delete process.env.DIBIBOX_DATA_DIR;
	else process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

test('measures through the API and leaves nothing behind', async () => {
	const account = await createFirstAccount('tester', 'probe-only-pass-1');
	const running = startBenchmark(account, 0.3);
	expect(clearBenchmarks).toThrow('진행 중');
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
	// 측정하지 않은 항목은 0명
	expect(estimateUsers(result, DEFAULT_ASSUMPTION, 'read')).toBe(0);
	expect(estimateUsers(result, { interval: 10, queries: 5, ratio: 10 })).toBe(600);
	expect(estimateUsers(result, { interval: 0, queries: 5, ratio: 10 })).toBe(0);
});

test('tries the given condition at its own pace and judges it', async () => {
	const account = { id: (systemDb().query('SELECT id FROM accounts').get() as { id: string }).id, name: 'tester' };
	const condition = { users: 100, interval: 10, queries: 5, writes: 10 };
	const result = (await startCondition(account, condition, 1))!;
	expect(result.required).toBe(50);
	expect(result.target!.failed).toBe(0);
	// 필요한 속도로만 보낸다.
	expect(result.target!.perSecond).toBeGreaterThan(45);
	expect(result.target!.perSecond).toBeLessThan(55);
	expect(conditionHistory()).toEqual([result]);
	expect(benchHistory()).toHaveLength(1);

	// 최대치를 넘는 조건은 보내 보지 않고 부족으로 본다.
	const heavy = (await startCondition(account, { ...condition, users: 1_000_000 }, 0.3))!;
	expect(heavy.target).toBeNull();
	expect(verdict(heavy)).toBe('short');
	expect(conditionHistory()).toEqual([heavy, result]);

	const report = benchReport(benchHistory(), conditionHistory());
	for (const part of ['## 내 조건으로 시험', '## 서비스별 동시 사용자', '## 측정한 수치', '이 서버로는 부족합니다']) expect(report).toContain(part);
	expect(report).not.toContain(account.name);

	clearBenchmarks();
	expect(benchHistory()).toEqual([]);
	expect(conditionHistory()).toEqual([]);
	expect(systemDb().query('SELECT count(*) AS n FROM databases').get()).toEqual({ n: 0 });
}, 20_000);

test('judges by the share of the limit, slow answers and failures', () => {
	const target = { perSecond: 100, median: 5, p99: 20, failed: 0 };
	const base: ConditionResult = { at: 0, condition: { users: 1, interval: 1, queries: 1, writes: 0 }, required: 100, max: 1000, target };
	expect(verdict(base)).toBe('ok');
	expect(verdict({ ...base, max: 200 })).toBe('caution');
	expect(verdict({ ...base, max: 120 })).toBe('short');
	expect(verdict({ ...base, target: { ...target, p99: 200 } })).toBe('caution');
	expect(verdict({ ...base, target: { ...target, failed: 1 } })).toBe('short');
	expect(checkCondition(base.condition)).toBe('');
	expect(checkCondition({ ...base.condition, users: 0 })).toContain('동시 사용자');
	expect(checkCondition({ ...base.condition, writes: NaN })).toContain('쓰기');
});
