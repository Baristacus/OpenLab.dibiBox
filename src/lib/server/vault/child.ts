/* 암호 DB를 여는 자식 프로세스. 열쇠와 평문은 이 안에만 있고 로그는 남기지 않는다. */
import { AppError } from '../errors.ts';
import type { Job, Reply } from './runner.ts';
import { Vault, VaultError, type TableSpec } from './vault.ts';

const limit = Number(process.env.DIBIBOX_VAULT_CHILD_BYTES);

// SQL이 도는 동안 이 흐름은 막히므로, 메모리와 부모 프로세스는 다른 스레드에서 지켜본다.
const watch = `const parent = process.ppid; setInterval(() => {
	if (process.ppid !== parent || process.memoryUsage.rss() > ${limit}) process.kill(process.pid, 'SIGKILL')
}, 20)`;
const watcher = new Worker(URL.createObjectURL(new Blob([watch], { type: 'application/javascript' })));
(watcher as unknown as { unref(): void }).unref();

function work({ path, method, args }: Job) {
	if (method === 'create') {
		const [tables, login, password] = args as [TableSpec[], string, string];
		const { close, ...user } = Vault.createWithUser(path, tables, login, password);
		close();
		return user;
	}
	// 요청마다 열고 닫아, 파일을 지우거나 바꿔도 옛 파일을 붙들지 않는다.
	const vault = Vault.open(path);
	try {
		return (vault[method] as (...a: unknown[]) => unknown).apply(vault, args);
	} finally {
		vault.close();
	}
}

process.on('message', (job: Job) => {
	let reply: Reply;
	try {
		reply = { ok: true, value: work(job) };
	} catch (error) {
		// 문장 검사의 거절(AppError)도 이유를 그대로 전한다. 그 밖의 오류는 내용을 버린다.
		const known = error instanceof VaultError || error instanceof AppError;
		reply = { ok: false, code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : '실행에 실패했습니다.' };
	}
	// 큰 요청을 처리한 프로세스를 계속 쓰면 다음 요청이 한도에 걸리므로 새로 띄우게 한다.
	process.send!({ ...reply, recycle: process.memoryUsage.rss() > limit / 2 });
});
process.on('disconnect', () => process.exit(0));
process.send!({ ready: true });
