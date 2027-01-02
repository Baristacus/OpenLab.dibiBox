/* 암호 DB의 비밀번호 대입 막기와 오류 바꾸기. HTTP API와 관리 화면이 함께 쓴다. */
import { AppError } from '../errors.ts';
import { VaultError } from './errors.ts';

const MAX_FAILURES = 5;
const LOCK_MS = 10 * 60 * 1000;
const failures = new Map<string, { count: number; until: number }>();

/** 부르는 쪽이 서비스의 서버 하나라서 주소 대신 대상(아이디, 접속 열쇠)마다 센다. */
export async function limited<T>(key: string, work: () => Promise<T>) {
	const now = Date.now();
	if (failures.size > 10_000) for (const [name, entry] of failures) if (entry.until < now) failures.delete(name);
	let entry = failures.get(key);
	if (!entry || entry.until < now) entry = { count: 0, until: 0 };
	if (entry.count >= MAX_FAILURES)
		throw new AppError(429, 'TOO_MANY_ATTEMPTS', '여러 번 틀렸습니다. 10분 뒤에 다시 시도하세요.');
	// 검사 전에 먼저 센다. 동시에 여러 번 보내도 한도를 넘지 못한다.
	failures.set(key, { count: entry.count + 1, until: now + LOCK_MS });
	try {
		const result = await work();
		failures.delete(key);
		return result;
	} catch (error) {
		// 만료된 열쇠도 센다. 세지 않고 지우면, 틀린 열쇠를 끼워 넣어 비밀번호 실패 횟수를 되돌릴 수 있다.
		if (!['AUTH_FAILED', 'SESSION_EXPIRED'].includes((error as { code?: string }).code ?? '')) failures.delete(key);
		throw error;
	}
}

export const loginKey = (record: { id: string }, kind: string, login: string) =>
	`${record.id}:${kind}:${login.trim().normalize('NFC').toLowerCase()}`;

const STATUS: Record<string, number> = {
	AUTH_FAILED: 401,
	SESSION_EXPIRED: 401,
	NOT_YOURS: 403,
	MASTER_ACCOUNT: 403,
	NOT_MASTER: 403,
	READ_ONLY: 403,
	QUERY_TIMEOUT: 408,
	DATABASE_EXISTS: 409,
	STRUCTURE_DISABLED: 403,
	STRUCTURE_CONFLICT: 409,
	LOGIN_TAKEN: 409,
	INTERNAL_ERROR: 500,
	SERVER_BUSY: 503
};

export async function asAppError<T>(work: () => Promise<T>) {
	try {
		return await work();
	} catch (error) {
		if (error instanceof VaultError) throw new AppError(STATUS[error.code] ?? 400, error.code, error.message);
		if (error instanceof AppError) throw error;
		// 암호 DB는 로그를 남기지 않는다. 예상 못 한 오류도 내용을 버려, 출력하는 곳까지 가지 않게 한다.
		throw new AppError(500, 'INTERNAL_ERROR', '서버에서 오류가 났습니다.');
	}
}
