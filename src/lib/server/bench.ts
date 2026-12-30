/*
 * 성능 측정. 임시 데이터베이스를 만들어 실제 API 처리 과정(키 확인, 문장 검사, SQL 실행)에 요청을 보내고 지운다.
 * 서버 안에서 부르므로 네트워크와 HTTP 연결에 드는 시간은 빠진다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { SCENARIOS, type BenchResult, type Measure, type ScenarioId } from '../bench.ts';
import { app } from './api/app.ts';
import { alone, assertIdle } from './backup.ts';
import { createBenchDatabase, filePath, removeBenchDatabases } from './db/databases.ts';
import { runner } from './db/runner.ts';
import { dataDir, systemDb } from './db/system.ts';
import { issueKey } from './keys/index.ts';

const CONCURRENCY = 50;
const ROWS = 10_000;
const KEEP = 10;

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

export function benchHistory(): BenchResult[] {
	try {
		return JSON.parse(readFileSync(historyPath(), 'utf8'));
	} catch {
		return [];
	}
}

/** 측정을 시작하고 끝날 때 결과를 주는 약속을 돌려준다. 다른 작업 중이면 바로 오류를 던진다. */
export function startBenchmark(account: { id: string; name: string }, seconds = 8) {
	assertIdle();
	Object.assign(state, { running: true, step: '준비', done: 0, error: '' });
	return alone(() => measureAll(account, seconds))
		.catch((error) => {
			console.error(error);
			state.error = '측정하지 못했습니다. 서버 로그를 확인하세요.';
			return null;
		})
		.finally(() => (state.running = false));
}

async function measureAll(account: { id: string; name: string }, seconds: number) {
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
		const requests: Record<ScenarioId, () => Promise<boolean>> = {
			read,
			write,
			mixed: () => (Math.random() < 0.9 ? read() : write())
		};

		const measures: Measure[] = [];
		for (const { id, label } of SCENARIOS) {
			state.step = label;
			measures.push({ id, ...(await measure(requests[id], seconds)) });
			state.done++;
		}
		const cpu = cpus();
		const result: BenchResult = { at: Date.now(), seconds, concurrency: CONCURRENCY, cpu: cpu[0]?.model ?? '', cores: cpu.length, measures };
		writeFileSync(historyPath(), JSON.stringify([result, ...benchHistory()].slice(0, KEEP)), { mode: 0o600 });
		return result;
	} finally {
		// 실행 중인 SQL이 끝난 뒤에 파일을 지운다.
		await runner.exclusive(filePath(record), removeBenchDatabases);
		systemDb().run('PRAGMA wal_checkpoint(TRUNCATE)');
	}
}

async function measure(request: () => Promise<boolean>, seconds: number) {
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
	times.sort((a, b) => a - b);
	const at = (part: number) => Math.round((times[Math.floor(times.length * part)] ?? 0) * 10) / 10;
	return {
		perSecond: Math.round(times.length / ((performance.now() - began) / 1000)),
		median: at(0.5),
		p99: at(0.99),
		failed
	};
}
