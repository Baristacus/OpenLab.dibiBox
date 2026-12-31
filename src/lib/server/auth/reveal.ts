import type { Cookies } from '@sveltejs/kit';
import { AppError } from '../errors.ts';
import { hashToken } from '../keys/index.ts';
import { SESSION_COOKIE, verifyLogin, type Account } from './index.ts';

/*
 * 저장한 키를 다시 보여 주기 전에 비밀번호를 확인한다. 열려 있는 화면을 누가 가져가도 키를 꺼내지 못하게 한다.
 * 한 번 확인하면 그 로그인 세션은 몇 분 동안 다시 묻지 않는다.
 */
const UNLOCK_MS = 5 * 60 * 1000;
const unlocked = new Map<string, number>();

export async function confirmReveal(session: string, account: Account, password: string, address: string) {
	const now = Date.now();
	for (const [key, until] of unlocked) if (until < now) unlocked.delete(key);
	if (unlocked.has(session)) return;
	if (!password) throw new AppError(401, 'PASSWORD_REQUIRED', '비밀번호를 입력하세요.');
	await verifyLogin(account.name, password, address).catch((error) => {
		// 여기서는 비밀번호만 묻는다.
		if (error instanceof AppError && error.code === 'LOGIN_FAILED')
			throw new AppError(401, error.code, '비밀번호가 맞지 않습니다.');
		throw error;
	});
	unlocked.set(session, now + UNLOCK_MS);
}

/** 키 보기 주소의 공통 처리. 본문은 { id, password? }이고 { secret }을 돌려준다. */
export async function revealResponse(
	event: { request: Request; cookies: Cookies; locals: { account: Account | null }; getClientAddress: () => string },
	find: (account: Account, keyId: string) => string | Promise<string>
) {
	const headers = { 'cache-control': 'no-store' };
	try {
		const account = event.locals.account!;
		const { id, password } = await event.request.json().catch(() => ({}));
		const session = hashToken(event.cookies.get(SESSION_COOKIE) ?? '');
		await confirmReveal(session, account, String(password ?? ''), event.getClientAddress());
		return Response.json({ secret: await find(account, String(id ?? '')) }, { headers });
	} catch (error) {
		if (!(error instanceof AppError)) throw error;
		return Response.json({ code: error.code, message: error.message }, { status: error.status, headers });
	}
}
