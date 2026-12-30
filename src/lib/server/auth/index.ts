import type { Cookies } from '@sveltejs/kit';
import { AppError } from '../errors.ts';
import { assertName } from '../db/names.ts';
import { newId, systemDb } from '../db/system.ts';
import { hashToken, randomToken } from '../keys/index.ts';

export const SESSION_COOKIE = 'dibibox_session';
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCK_MS = 10 * 60 * 1000;

export interface Account {
	id: string;
	name: string;
}

export function hasAccount() {
	return systemDb().query('SELECT 1 FROM accounts LIMIT 1').get() !== null;
}

function assertPassword(password: string) {
	if (password.length < 8 || password.length > 200)
		throw new AppError(400, 'WEAK_PASSWORD', '비밀번호는 8자 이상으로 정합니다.');
}

/** 1단계는 계정 하나만 만든다. */
export async function createFirstAccount(name: string, password: string): Promise<Account> {
	assertName(name, '계정 이름');
	assertPassword(password);
	const hash = await Bun.password.hash(password);
	const db = systemDb();
	return db.transaction(() => {
		if (hasAccount()) throw new AppError(409, 'ACCOUNT_EXISTS', '이미 계정이 있습니다. 로그인하세요.');
		return db
			.query('INSERT INTO accounts (id, name, password_hash, created_at) VALUES ($id, $name, $hash, $now) RETURNING id, name')
			.get({ id: newId(), name, hash, now: Date.now() }) as Account;
	})();
}

const failures = new Map<string, { count: number; until: number }>();

export async function verifyLogin(name: string, password: string, address: string): Promise<Account> {
	const entry = failures.get(address);
	if (entry && entry.until < Date.now()) failures.delete(address);
	if ((failures.get(address)?.count ?? 0) >= MAX_FAILURES)
		throw new AppError(429, 'TOO_MANY_ATTEMPTS', '로그인에 여러 번 실패했습니다. 10분 뒤에 다시 시도하세요.');
	// 검사 전에 먼저 센다. 동시에 여러 번 보내도 한도를 넘지 못한다.
	failures.set(address, { count: (failures.get(address)?.count ?? 0) + 1, until: Date.now() + LOCK_MS });

	const row = systemDb().query('SELECT * FROM accounts WHERE name = $name').get({ name }) as
		| (Account & { password_hash: string })
		| null;
	if (!row || !(await Bun.password.verify(password, row.password_hash)))
		throw new AppError(401, 'LOGIN_FAILED', '계정 이름이나 비밀번호가 맞지 않습니다.');
	failures.delete(address);
	return { id: row.id, name: row.name };
}

/** 지금 비밀번호를 확인하고 바꾼다. 모든 로그인 세션이 끝나므로, 이어서 쓰려면 새 세션을 시작한다. */
export async function changePassword(account: Account, current: string, next: string, address: string) {
	assertPassword(next);
	await verifyLogin(account.name, current, address).catch((error) => {
		if (error instanceof AppError && error.code === 'LOGIN_FAILED')
			throw new AppError(401, 'LOGIN_FAILED', '지금 비밀번호가 맞지 않습니다.');
		throw error;
	});
	const hash = await Bun.password.hash(next);
	const db = systemDb();
	db.transaction(() => {
		db.query('UPDATE accounts SET password_hash = $hash WHERE id = $id').run({ hash, id: account.id });
		db.query('DELETE FROM sessions WHERE account_id = $id').run({ id: account.id });
	})();
}

function setCookie(cookies: Cookies, token: string, secure: boolean) {
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'strict',
		secure,
		maxAge: SESSION_MS / 1000
	});
}

export function startSession(cookies: Cookies, accountId: string, secure: boolean) {
	const token = randomToken();
	systemDb().query('DELETE FROM sessions WHERE expires_at < $now').run({ now: Date.now() });
	systemDb()
		.query('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($hash, $accountId, $expires)')
		.run({ hash: hashToken(token), accountId, expires: Date.now() + SESSION_MS });
	setCookie(cookies, token, secure);
}

/** 쓰는 동안 만료 시각을 늘린다(하루에 한 번 정도만 저장). */
export function readSession(cookies: Cookies, secure: boolean): Account | null {
	const token = cookies.get(SESSION_COOKIE);
	if (!token) return null;
	const hash = hashToken(token);
	const row = systemDb()
		.query(
			`SELECT a.id, a.name, s.expires_at FROM sessions s JOIN accounts a ON a.id = s.account_id
			 WHERE s.token_hash = $hash AND s.expires_at > $now`
		)
		.get({ hash, now: Date.now() }) as (Account & { expires_at: number }) | null;
	if (!row) return null;
	if (row.expires_at - Date.now() < SESSION_MS - 24 * 60 * 60 * 1000) {
		systemDb()
			.query('UPDATE sessions SET expires_at = $expires WHERE token_hash = $hash')
			.run({ expires: Date.now() + SESSION_MS, hash });
		setCookie(cookies, token, secure);
	}
	return { id: row.id, name: row.name };
}

export function endSession(cookies: Cookies) {
	const token = cookies.get(SESSION_COOKIE);
	if (token) systemDb().query('DELETE FROM sessions WHERE token_hash = $hash').run({ hash: hashToken(token) });
	cookies.delete(SESSION_COOKIE, { path: '/' });
}
