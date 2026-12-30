/*
 * 성능 측정. 임시 데이터베이스를 만들어 실제 API 처리 과정(키 확인, 문장 검사, SQL 실행)에 요청을 보내고 지운다.
 * 서버 안에서 부르므로 네트워크와 HTTP 연결에 드는 시간은 빠진다.
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import {
	requiredRate,
	SCENARIOS,
	type BenchResult,
	type Condition,
	type ConditionResult,
	type Measure,
	type ScenarioId
} from '../bench.ts';
import { app } from './api/app.ts';
import { alone, assertIdle } from './backup.ts';
import { createBenchDatabase, filePath, removeBenchDatabases } from './db/databases.ts';
import { runner } from './db/runner.ts';
import { dataDir, systemDb } from './db/system.ts';
import { issueKey } from './keys/index.ts';

const CONCURRENCY = 50;
const ROWS = 10_000;
const KEEP = 10;
/** 실행기의 대기 한도(1,000)보다 조금 적게 */
const MAX_IN_FLIGHT = 900;

export interface BenchStatus {
	running: boolean;
	/** 진행 중인 항목과, 몇 번째인지 */
	step: string;
	done: number;
	total: number;
	error: string;
}

// 개발 서버가 모듈을 다시 읽어도 상태가 하나이게 전역에 둔다.
const state = ((globalThis as { dibiboxBench?: BenchStatus }).dibiboxBench ??= {
	running: false,
	step: '',
	done: 0,
	total: SCENARIOS.length,
	error: ''
});

export const benchStatus = (): BenchStatus => ({ ...state });

// 이 서버의 값이라 백업에 담지 않는다. 다른 서버에 복구해도 따라가지 않는다.
const historyPath = () => join(dataDir(), 'benchmarks.json');

const conditionPath = () => join(dataDir(), 'benchmark-condition.json');

function readJson<T>(path: string, fallback: T): T {
	try {
		return JSON.parse(readFileSync(path, 'utf8'));
	} catch {
		return fallback;
	}
}
export const benchHistory = () => readJson<BenchResult[]>(historyPath(), []);
/** 내 조건으로 시험한 결과. 새것이 앞이다. 처음 버전은 하나만 담았다. */
export const conditionHistory = () => [readJson<ConditionResult | ConditionResult[]>(conditionPath(), [])].flat();

/** 남긴 측정 결과를 모두 지운다. 측정 중에는 지우지 않는다. */
export function clearBenchmarks() {
	assertIdle();
	rmSync(historyPath(), { force: true });
	rmSync(conditionPath(), { force: true });
	state.error = '';
}

type Account = { id: string; name: string };
type Send = () => Promise<boolean>;
/** 임시 데이터베이스에 보내는 요청. writes는 쓰기 비율(0~1). */
type Requests = (writes: number) => Send;

function start<T>(total: number, run: () => Promise<T>) {
	assertIdle();
	Object.assign(state, { running: true, step: '준비', done: 0, total, error: '' });
	return alone(run)
		.catch((error) => {
			console.error(error);
			state.error = '측정하지 못했습니다. 서버 로그를 확인하세요.';
			return null;
		})
		.finally(() => (state.running = false));
}

/** 측정을 시작하고 끝날 때 결과를 주는 약속을 돌려준다. 다른 작업 중이면 바로 오류를 던진다. */
export const startBenchmark = (account: Account, seconds = 8) =>
	start(SCENARIOS.length, () =>
		withDatabase(account, async (requests) => {
			const writes: Record<ScenarioId, number> = { read: 0, write: 1, mixed: 0.1 };
			const measures: Measure[] = [];
			for (const { id, label } of SCENARIOS) {
				state.step = label;
				measures.push({ id, ...(await measure(requests(writes[id]), seconds)) });
				state.done++;
			}
			const cpu = cpus();
			const result: BenchResult = { at: Date.now(), seconds, concurrency: CONCURRENCY, cpu: cpu[0]?.model ?? '', cores: cpu.length, measures };
			writeFileSync(historyPath(), JSON.stringify([result, ...benchHistory()].slice(0, KEEP)), { mode: 0o600 });
			return result;
		})
	);

/** 최대치를 잰 뒤, 조건에 필요한 속도 그대로 보내 본다. */
export const startCondition = (account: Account, condition: Condition, seconds = 8) =>
	start(2, () =>
		withDatabase(account, async (requests) => {
			const request = requests(condition.writes / 100);
			const required = requiredRate(condition);
			state.step = '최대 처리량';
			const max = (await measure(request, seconds)).perSecond;
			state.done++;
			state.step = '내 조건대로 보내기';
			const target = required <= max ? await paced(request, required, seconds) : null;
			state.done++;
			const cpu = cpus();
			const result: ConditionResult = { at: Date.now(), cpu: cpu[0]?.model ?? '', cores: cpu.length, condition, required, max, target };
			writeFileSync(conditionPath(), JSON.stringify([result, ...conditionHistory()].slice(0, KEEP)), { mode: 0o600 });
			return result;
		})
	);

async function withDatabase<T>(account: Account, run: (requests: Requests) => Promise<T>) {
	const record = createBenchDatabase(account);
	try {
		const key = issueKey(record.id, 'bench', 'rw');
		const call = async (path: 'query' | 'exec', sql: string, params = {}) => {
			const response = await app.handle(
				new Request(`http://localhost/api/${account.name}/${record.name}/${path}`, {
					method: 'POST',
					headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
					body: JSON.stringify({ sql, params })
				})
			);
			await response.arrayBuffer();
			return response.ok;
		};

		for (const sql of [
			'CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT, body TEXT)',
			`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < ${ROWS})
			 INSERT INTO posts SELECT i, 'title ' || i, printf('%.500c', 'x') FROM n`
		])
			if (!(await call('exec', sql))) throw new Error('측정용 데이터를 만들지 못했습니다.');

		const read = () =>
			call('query', 'SELECT id, title, body FROM posts WHERE id <= $max ORDER BY id DESC LIMIT 20', {
				max: 1 + Math.floor(Math.random() * ROWS)
			});
		const write = () => call('exec', 'INSERT INTO posts (title, body) VALUES ($title, $body)', { title: 'new', body: 'y'.repeat(500) });
		return await run((writes) => () => (Math.random() < writes ? write() : read()));
	} finally {
		// 실행 중인 SQL이 끝난 뒤에 파일을 지운다.
		await runner.exclusive(filePath(record), removeBenchDatabases);
		systemDb().run('PRAGMA wal_checkpoint(TRUNCATE)');
	}
}

function summarize(times: number[], failed: number, began: number) {
	times.sort((a, b) => a - b);
	const at = (part: number) => Math.round((times[Math.floor(times.length * part)] ?? 0) * 10) / 10;
	return {
		perSecond: Math.round((times.length / ((performance.now() - began) / 1000)) * 10) / 10,
		median: at(0.5),
		p99: at(0.99),
		failed
	};
}

/** 응답을 기다리지 않고 초당 rate건의 속도로 보낸다. 밀려서 너무 많이 쌓이면 실패로 센다. */
async function paced(request: Send, rate: number, seconds: number) {
	const times: number[] = [];
	const sent: Promise<void>[] = [];
	let failed = 0;
	let waiting = 0;
	const total = Math.max(1, Math.round(rate * seconds));
	const began = performance.now();
	for (let i = 0; i < total; i++) {
		const wait = began + (i / rate) * 1000 - performance.now();
		if (wait > 1) await Bun.sleep(wait);
		// 쉬지 않고 보낼 때에도 응답을 처리할 틈을 준다.
		else if (i % 20 === 0) await Bun.sleep(0);
		if (waiting >= MAX_IN_FLIGHT) {
			failed++;
			continue;
		}
		waiting++;
		const started = performance.now();
		sent.push(
			request().then((ok) => {
				waiting--;
				if (ok) times.push(performance.now() - started);
				else failed++;
			})
		);
	}
	// 마지막 요청의 몫까지 채운 시간으로 나눈다.
	const rest = began + seconds * 1000 - performance.now();
	if (rest > 0) await Bun.sleep(rest);
	await Promise.all(sent);
	return summarize(times, failed, began);
}

async function measure(request: Send, seconds: number) {
	const times: number[] = [];
	let failed = 0;
	const began = performance.now();
	const end = began + seconds * 1000;
	await Promise.all(
		Array.from({ length: CONCURRENCY }, async () => {
			while (performance.now() < end) {
				const started = performance.now();
				if (await request()) times.push(performance.now() - started);
				else failed++;
			}
		})
	);
	return summarize(times, failed, began);
}
