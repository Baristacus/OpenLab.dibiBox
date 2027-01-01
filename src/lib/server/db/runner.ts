import type { Subprocess } from 'bun';
import { AppError } from '../errors.ts';

/*
 * 사용자 SQL은 별도 프로세스에서 실행한다. SQLite 실행은 동기라서 서버 안에서 돌리면 다른 요청이 모두 멈추고,
 * 작업자 스레드는 terminate()로도 실행 중인 문장이 끊기지 않는다. 프로세스는 강제로 끝낼 수 있고,
 * 쓰던 트랜잭션은 SQLite가 되돌린다.
 */

export type Job = { path: string } & (
	| { kind: 'query'; sql: string; params: object; maxRows: number }
	| { kind: 'write'; statements: { sql: string; params: object }[]; transaction: boolean }
	| { kind: 'migrate'; statements: string[]; keep: string; dryRun: boolean }
	| { kind: 'count' }
	| { kind: 'schema' }
);

type Reply = { ok: true; value: any } | { ok: false; code?: string; message: string };

// 빌드 결과에도 그대로 실리도록 자식 프로세스의 코드는 문자열로 둔다(bun -e).
const CHILD = String.raw`
const { Database } = require('bun:sqlite');
const { chmodSync, renameSync, rmSync } = require('node:fs');

// 서버가 강제 종료되면 시간을 재던 쪽도 사라진다. SQL을 실행하는 동안에는 이 흐름이 막히므로 다른 스레드에서 지켜본다.
const watch = "const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.kill(process.pid, 'SIGKILL') }, 1000)";
new Worker(URL.createObjectURL(new Blob([watch], { type: 'application/javascript' }))).unref();

function open(path, mode) {
	// WAL 모드 데이터베이스는 보조 파일(-wal, -shm)이 없으면 읽기 전용으로 열 수 없다.
	// 읽는 동안 쓰기 연결 하나를 함께 열어 보조 파일을 만들어 둔다. SQL은 읽기 전용 연결에서만 실행한다.
	let keeper;
	if (mode === 'read') {
		keeper = new Database(path, { readwrite: true });
		// 다른 프로세스가 쓰는 중이면 잠깐 기다린다. 첫 조회보다 먼저 정해야 한다.
		keeper.run('PRAGMA busy_timeout = 5000');
		keeper.query('SELECT 1 FROM sqlite_schema LIMIT 1').get();
	}
	const db = new Database(path, { ...(mode === 'read' ? { readonly: true } : { readwrite: true }), strict: true, safeIntegers: true });
	db.run('PRAGMA busy_timeout = 5000');
	if (mode === 'write') db.run('PRAGMA foreign_keys = ON');
	return { db, close: () => (db.close(), keeper?.close()) };
}

// 정수는 BigInt로 읽어, JSON 숫자로 정확히 담을 수 없는 큰 값(2^53 초과)만 문자열로 돌려준다.
function plain(value) {
	if (typeof value === 'bigint') return value >= -9007199254740991n && value <= 9007199254740991n ? Number(value) : String(value);
	if (Array.isArray(value)) return value.map(plain);
	if (value && typeof value === 'object' && !(value instanceof Uint8Array))
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
	return value;
}

const work = {
	query(db, { sql, params, maxRows }) {
		const statement = db.prepare(sql);
		try {
			// 한 행씩 읽어, 한도를 넘는 결과를 통째로 메모리에 올리지 않는다.
			const columns = statement.columnNames;
			// 읽은 행은 객체라 열 이름이 겹치면 값이 사라진다. 그때만 values()로 한 번 더 실행한다.
			const unique = new Set(columns).size === columns.length;
			const rows = [];
			let count = 0;
			for (const row of statement.iterate(params)) {
				if (++count > maxRows) throw Object.assign(new Error(), { code: 'TOO_MANY_ROWS' });
				if (unique) rows.push(columns.map((column) => row[column]));
			}
			return { columns, rows: unique || !count ? rows : statement.values(params) };
		} finally {
			statement.finalize();
		}
	},
	write(db, { statements, transaction }) {
		const run = () =>
			statements.map(({ sql, params }) => {
				const statement = db.prepare(sql);
				try {
					const columns = statement.columnNames;
					if (!columns.length) {
						const { changes, lastInsertRowid } = statement.run(params);
						return { changes, lastInsertId: lastInsertRowid };
					}
					// 행을 돌려주는 문장(RETURNING 등)은 run()으로 실행하면 행을 잃는다.
					const before = db.query('SELECT total_changes() AS n').get().n;
					const rows = statement.values(params);
					const after = db.query('SELECT total_changes() AS n, changes() AS changes, last_insert_rowid() AS id').get();
					return { changes: after.n === before ? 0 : after.changes, lastInsertId: after.id, columns, rows };
				} finally {
					statement.finalize();
				}
			});
		return transaction ? db.transaction(run)() : run();
	},
	// 테이블을 다시 만드는 변경을 안전하게 적용한다. 외래 키를 끈 연결이라 옛 테이블을 지워도 연결된 행이 지워지지 않으며,
	// 끝에 참조가 새로 깨졌는지 검사해 깨졌으면 전부 되돌린다.
	// 시험 실행은 같은 일을 사본에서 하고 버린다. 원본과 직전 사본은 그대로다.
	migrate(db, { statements, keep, dryRun }) {
		const broken = (db) => {
			const counts = new Map();
			for (const { table, parent } of db.query('PRAGMA foreign_key_check').all()) {
				const key = table + ' → ' + parent;
				counts.set(key, (counts.get(key) ?? 0) + 1);
			}
			return counts;
		};
		// SQLite가 문장 하나로 읽은 만큼만 실행한다. run()은 뒤에 붙은 문장까지 실행해,
		// 그 안의 COMMIT이 묶음을 끝내 버릴 수 있다.
		const one = (db, sql) => {
			const statement = db.prepare(sql);
			try {
				const read = statement.toString();
				if (!sql.startsWith(read) || sql.slice(read.length).replace(/--[^\n]*|\/\*[\s\S]*?(\*\/|$)|[\s;]/g, ''))
					throw new Error('한 문장으로 읽을 수 없습니다. 트리거 안의 begin, end 같은 이름과 파라미터를 확인하세요.');
				statement.run();
			} finally {
				statement.finalize();
			}
		};
		// 테이블, 인덱스, 뷰, 트리거의 적용 전후를 견준다. 데이터가 바뀐 것은 담지 않는다.
		// 가상 테이블이 스스로 만드는 테이블은 뺀다.
		const objects = (db) =>
			new Map(
				db
					.query(
						"SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' " +
							"AND name NOT IN (SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow')"
					)
					.all()
					.map(({ type, name, sql }) => [type + '\0' + name, { type, name, sql }])
			);
		const diff = (old, now) => {
			const changes = { created: [], altered: [], dropped: [] };
			for (const [key, { type, name, sql }] of now) {
				if (!old.has(key)) changes.created.push({ type, name });
				else if (old.get(key).sql !== sql) changes.altered.push({ type, name });
			}
			for (const [key, { type, name }] of old) if (!now.has(key)) changes.dropped.push({ type, name });
			return changes;
		};
		const apply = (db) =>
			db.transaction(() => {
				const before = broken(db);
				const old = objects(db);
				statements.forEach((sql, i) => {
					try {
						one(db, sql);
					} catch (error) {
						throw Object.assign(new Error((i + 1) + '번째 문장에서 실패했습니다: ' + error.message), { code: error.code });
					}
				});
				for (const [key, count] of broken(db)) {
					if (count > (before.get(key) ?? 0))
						throw Object.assign(new Error(key + ' 참조가 ' + count + '건 깨집니다.'), { code: 'FOREIGN_KEY_BROKEN' });
				}
				return diff(old, objects(db));
			}).immediate();
		const temp = keep + (dryRun ? '.dryrun' : '.tmp');
		const clear = () => ['', '-wal', '-shm', '-journal'].forEach((suffix) => rmSync(temp + suffix, { force: true }));
		clear();
		db.query('VACUUM INTO $temp').run({ temp });
		chmodSync(temp, 0o600);
		let changes;
		try {
			if (dryRun) {
				const copy = new Database(temp, { readwrite: true, strict: true, safeIntegers: true });
				try {
					changes = apply(copy);
				} finally {
					copy.close();
				}
			} else {
				changes = apply(db);
				// 성공했을 때만 직전 사본을 바꾼다.
				renameSync(temp, keep);
			}
		} finally {
			clear();
		}
		return { statements: statements.length, changes };
	},
	count(db) {
		return db
			.query("SELECT count(*) AS total FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
			.get().total;
	},
	schema(db) {
		const objects = db
			.query("SELECT type, name, sql FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name")
			.all();
		return objects.map(({ type, name, sql }) => ({
			name,
			type,
			sql,
			columns: db.query('SELECT name, type, "notnull" AS "notNull", dflt_value AS defaultValue, pk FROM pragma_table_info($name)').all({ name }),
			indexes: db.query('SELECT name, "unique" FROM pragma_index_list($name)').all({ name }),
			foreignKeys: db.query('SELECT "from", "table", "to" FROM pragma_foreign_key_list($name)').all({ name })
		}));
	}
};

process.on('message', (job) => {
	let reply, handle;
	try {
		handle = open(job.path, job.kind === 'write' || job.kind === 'migrate' ? job.kind : 'read');
		reply = { ok: true, value: plain(work[job.kind](handle.db, job)) };
	} catch (error) {
		reply = { ok: false, code: error?.code, message: String(error?.message ?? error) };
	} finally {
		handle?.close();
	}
	process.send(reply);
});
process.on('disconnect', () => process.exit(0));
`;

const SIZE = 4;
/** 데이터베이스 하나가 실행기를 모두 차지해 다른 데이터베이스가 기다리지 않게 한다. */
const PER_DATABASE = SIZE - 1;
const MAX_WAITING = 1000;
export const timeoutMs = () => Number(process.env.DIBIBOX_QUERY_TIMEOUT_MS) || 10_000;
/** 마이그레이션은 행을 전부 옮길 수 있어 더 기다린다. */
const limitMs = (job: Job) => (job.kind === 'migrate' ? Math.max(timeoutMs(), 60_000) : timeoutMs());

interface Task {
	job: Job;
	resolve: (value: any) => void;
	reject: (error: unknown) => void;
}
interface Runner {
	child: Subprocess;
	task?: Task;
	timer?: ReturnType<typeof setTimeout>;
}

function createPool() {
	const runners = new Set<Runner>();
	const waiting: Task[] = [];
	const locked = new Set<string>();
	let idleWaiters: (() => void)[] = [];

	const running = (path: string) => [...runners].filter((r) => r.task?.job.path === path).length;

	function settle(runner: Runner, finish: (task: Task) => void) {
		const { task } = runner;
		if (!task) return;
		clearTimeout(runner.timer);
		runner.task = undefined;
		finish(task);
		for (const wake of idleWaiters.splice(0)) wake();
		pump();
	}

	function spawn(): Runner {
		const runner: Runner = {
			child: Bun.spawn([process.execPath, '-e', CHILD], {
				// 단일 실행 파일로 만들었을 때도 -e로 자식 코드를 실행하게 한다. Bun으로 돌 때는 영향이 없다.
				env: { ...process.env, BUN_BE_BUN: '1' },
				stdio: ['ignore', 'ignore', 'inherit'],
				ipc(reply: Reply) {
					settle(runner, ({ resolve, reject }) => (reply.ok ? resolve(reply.value) : reject(reply)));
				},
				onExit() {
					runners.delete(runner);
					settle(runner, ({ reject }) => reject(new AppError(500, 'INTERNAL_ERROR', 'SQL 실행 프로세스가 멈췄습니다.')));
				}
			})
		};
		runner.child.unref();
		runners.add(runner);
		return runner;
	}

	function stop(runner: Runner) {
		runners.delete(runner);
		runner.child.kill('SIGKILL');
	}

	function pump() {
		// 마이그레이션은 그 데이터베이스를 혼자 쓴다. 기다리는 동안에는 뒤에 온 작업도 세워 둔다.
		const held = new Set([...runners].filter((r) => r.task?.job.kind === 'migrate').map((r) => r.task!.job.path));
		for (let i = 0; i < waiting.length; ) {
			const task = waiting[i];
			const { path, kind } = task.job;
			if (locked.has(path) || held.has(path) || running(path) >= (kind === 'migrate' ? 1 : PER_DATABASE)) {
				if (kind === 'migrate') held.add(path);
				i++;
				continue;
			}
			if (kind === 'migrate') held.add(path);
			const runner = [...runners].find((r) => !r.task) ?? (runners.size < SIZE ? spawn() : undefined);
			if (!runner) return;
			waiting.splice(i, 1);
			runner.task = task;
			runner.timer = setTimeout(() => {
				stop(runner);
				const seconds = limitMs(task.job) / 1000;
				settle(runner, ({ reject }) =>
					reject(new AppError(408, 'QUERY_TIMEOUT', `실행 시간이 ${seconds}초를 넘어 중단했습니다.`))
				);
			}, limitMs(task.job));
			runner.child.send(task.job);
		}
	}

	process.on('exit', () => runners.forEach(stop));

	return {
		run<T>(job: Job) {
			return new Promise<T>((resolve, reject) => {
				if (waiting.length >= MAX_WAITING)
					return reject(new AppError(503, 'SERVER_BUSY', '요청이 많습니다. 잠시 뒤에 다시 시도하세요.'));
				waiting.push({ job, resolve, reject });
				pump();
			});
		},
		/** 실행 중이거나 기다리는 SQL이 모두 끝날 때까지 기다린다. */
		async idle() {
			while (waiting.length || [...runners].some((r) => r.task)) await new Promise<void>((wake) => idleWaiters.push(wake));
		},
		/** 파일을 바꾸거나 지울 때: 실행 중인 SQL이 끝나기를 기다리고, 그동안 새로 시작하지 않는다. */
		async exclusive<T>(path: string, change: () => T): Promise<T> {
			while (locked.has(path) || running(path)) await new Promise<void>((wake) => idleWaiters.push(wake));
			locked.add(path);
			try {
				return change();
			} finally {
				locked.delete(path);
				for (const wake of idleWaiters.splice(0)) wake();
				pump();
			}
		}
	};
}

// 개발 서버가 모듈을 다시 읽어도 프로세스가 쌓이지 않게 전역에 하나만 둔다.
const global = globalThis as { dibiboxSqlRunner?: ReturnType<typeof createPool> };
export const runner = (global.dibiboxSqlRunner ??= createPool());
