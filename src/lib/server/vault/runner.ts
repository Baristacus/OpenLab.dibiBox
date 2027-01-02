/*
 * 암호 DB 작업은 별도 프로세스에서 실행한다. 사용자 SQL이 서버를 멈추지 않게 하고,
 * 시간이나 메모리 한도를 넘으면 프로세스를 끝낸다. 쓰던 트랜잭션은 SQLite가 되돌린다.
 * 열쇠와 평문이 섞일 수 있어 자식의 출력은 버린다.
 */
import type { Subprocess } from 'bun';
import { checkSql } from '../guard/index.ts';
import { VaultError } from './errors.ts';
import { childSource } from './source.ts';
import type { Vault } from './vault.ts';

type Method =
	| 'signup' | 'recover' | 'login' | 'logout' | 'me' | 'createApiKey' | 'listKeys' | 'revokeKey'
	| 'reissueRecovery' | 'changePassword' | 'changeLogin' | 'applyStructure' | 'structure' | 'setStructureApi' | 'withdraw' | 'adminDelete' | 'userCount' | 'userInfo' | 'requireMaster' | 'revealKey' | 'reissueApiKey' | 'setSessionDays' | 'migrate' | 'run' | 'batch' | 'describe' | 'keyInfo';

export interface Job {
	path: string;
	method: Method | 'create';
	args: unknown[];
}
export type Reply = { ok: true; value: unknown } | { ok: false; code: string; message: string };

// 묶은 코드는 윈도우의 명령줄 길이 제한(약 32K)보다 길어, 작은 시작 코드만 -e로 주고 본 코드는 IPC로 보낸다.
const LOADER =
	"process.once('message', (code) => import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))))";

const SIZE = 3;
/** 데이터베이스 하나가 실행기를 모두 차지하지 않게 한다. */
const PER_DATABASE = SIZE - 1;
const MAX_WAITING = 1000;

export interface Limits {
	timeoutMs: number;
	memoryBytes: number;
}
const defaults = (): Limits => ({
	timeoutMs: Number(process.env.DIBIBOX_VAULT_TIMEOUT_MS) || 30_000,
	memoryBytes: (Number(process.env.DIBIBOX_VAULT_MEMORY_MB) || 512) * 1024 * 1024
});

/** 파일을 쓰는 작업은 데이터베이스마다 하나씩만 실행해, 서로 잠금에 걸리지 않게 한다. */
function writes({ method, args }: Job) {
	if (['listKeys', 'describe', 'keyInfo', 'userCount', 'userInfo', 'requireMaster', 'revealKey', 'structure'].includes(method)) return false;
	if (method !== 'run' && method !== 'batch') return true;
	const sqls = method === 'run' ? [args[1] as string] : (args[1] as { sql: string }[]).map(({ sql }) => sql);
	try {
		for (const sql of sqls) checkSql(sql, 'read');
		return false;
	} catch {
		return true;
	}
}

interface Task {
	job: Job;
	write: boolean;
	resolve: (value: any) => void;
	reject: (error: unknown) => void;
}
interface Runner {
	child: Subprocess;
	/** 자식이 코드를 읽고 작업을 받을 준비가 됐는지. */
	ready: boolean;
	task?: Task;
	timer?: ReturnType<typeof setTimeout>;
}

export function createPool(limits: Limits = defaults()) {
	const runners = new Set<Runner>();
	const waiting: Task[] = [];
	const locked = new Set<string>();
	let idleWaiters: (() => void)[] = [];
	let code: string | undefined;

	const running = (path: string) => [...runners].filter((r) => r.task?.job.path === path);
	const wake = () => idleWaiters.splice(0).forEach((resume) => resume());

	function settle(runner: Runner, finish: (task: Task) => void) {
		const { task } = runner;
		if (!task) return;
		clearTimeout(runner.timer);
		runner.task = undefined;
		finish(task);
		wake();
		pump();
	}

	function stop(runner: Runner) {
		runners.delete(runner);
		runner.child.kill('SIGKILL');
	}

	function spawn(): Runner {
		const runner: Runner = {
			ready: false,
			child: Bun.spawn([process.execPath, '-e', LOADER], {
				env: { ...process.env, BUN_BE_BUN: '1', DIBIBOX_VAULT_CHILD_BYTES: String(limits.memoryBytes) },
				stdio: ['ignore', 'ignore', 'ignore'],
				ipc(reply: (Reply & { recycle?: boolean }) | { ready: true }) {
					if ('ready' in reply) {
						runner.ready = true;
						if (runner.task) runner.child.send(runner.task.job);
						return;
					}
					if (reply.recycle) stop(runner);
					settle(runner, ({ resolve, reject }) =>
						reply.ok ? resolve(reply.value) : reject(new VaultError(reply.code, reply.message))
					);
				},
				onExit() {
					runners.delete(runner);
					settle(runner, ({ reject }) =>
						reject(new VaultError('LIMIT_EXCEEDED', '메모리 한도를 넘었거나 실행 프로세스가 멈췄습니다.'))
					);
				}
			})
		};
		runner.child.unref();
		runner.child.send(code);
		runners.add(runner);
		return runner;
	}

	function pump() {
		for (let i = 0; i < waiting.length; ) {
			const task = waiting[i];
			const { path } = task.job;
			const busy = running(path);
			if (locked.has(path) || busy.length >= PER_DATABASE || (task.write && busy.some((r) => r.task!.write))) {
				i++;
				continue;
			}
			const runner = [...runners].find((r) => !r.task) ?? (runners.size < SIZE ? spawn() : undefined);
			if (!runner) return;
			waiting.splice(i, 1);
			runner.task = task;
			runner.timer = setTimeout(() => {
				stop(runner);
				settle(runner, ({ reject }) =>
					reject(new VaultError('QUERY_TIMEOUT', `실행 시간이 ${limits.timeoutMs / 1000}초를 넘어 중단했습니다.`))
				);
			}, limits.timeoutMs);
			if (runner.ready) runner.child.send(task.job);
		}
	}

	async function run<T>(job: Job) {
		code ??= await childSource();
		return new Promise<T>((resolve, reject) => {
			if (waiting.length >= MAX_WAITING)
				return reject(new VaultError('SERVER_BUSY', '요청이 많습니다. 잠시 뒤에 다시 시도하세요.'));
			waiting.push({ job, write: writes(job), resolve, reject });
			pump();
		});
	}

	const killAll = () => runners.forEach(stop);
	process.on('exit', killAll);

	return {
		call<M extends Method>(path: string, method: M, ...args: Parameters<Vault[M]>) {
			return run<ReturnType<Vault[M]>>({ path, method, args });
		},
		/** 첫 사용자와 함께 암호 DB를 만든다. */
		create(path: string, ...args: Parameters<typeof Vault.createWithUser> extends [string, ...infer R] ? R : never) {
			return run<{ userId: string; recoveryKey: string }>({ path, method: 'create', args });
		},
		/** 실행 중이거나 기다리는 작업이 모두 끝날 때까지 기다린다. */
		async idle() {
			while (waiting.length || [...runners].some((r) => r.task)) await new Promise<void>((resume) => idleWaiters.push(resume));
		},
		/** 파일을 바꾸거나 지울 때: 실행 중인 작업이 끝나기를 기다리고, 그동안 새로 시작하지 않는다. */
		async exclusive<T>(path: string, change: () => T): Promise<T> {
			while (locked.has(path) || running(path).length) await new Promise<void>((resume) => idleWaiters.push(resume));
			locked.add(path);
			try {
				return change();
			} finally {
				locked.delete(path);
				wake();
				pump();
			}
		},
		close() {
			process.off('exit', killAll);
			killAll();
		}
	};
}

// 개발 서버가 모듈을 다시 읽어도 프로세스가 쌓이지 않게 전역에 하나만 둔다.
const global = globalThis as { dibiboxVaultRunner?: ReturnType<typeof createPool> };
export const vaultRunner = (global.dibiboxVaultRunner ??= createPool());
