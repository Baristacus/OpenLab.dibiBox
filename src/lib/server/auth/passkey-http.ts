import { json, type Cookies } from '@sveltejs/kit';
import { AppError } from '../errors.ts';

const COOKIE = 'dibibox_passkey';

/** 진행 중인 등록/로그인을 이 브라우저에만 묶는다. */
export function setChallengeCookie(cookies: Cookies, token: string, url: URL) {
	cookies.set(COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'strict',
		secure: url.protocol === 'https:',
		maxAge: 300
	});
}

export function takeChallengeCookie(cookies: Cookies) {
	const token = cookies.get(COOKIE);
	cookies.delete(COOKIE, { path: '/' });
	return token;
}

/** AppError는 화면에 보여 줄 메시지로 돌려준다. */
export async function respond(run: () => Promise<unknown>) {
	try {
		return json(await run());
	} catch (error) {
		if (error instanceof AppError) return json({ message: error.message }, { status: error.status });
		throw error;
	}
}
