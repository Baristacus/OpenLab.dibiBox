import { startSession } from '#lib/server/auth/index.ts';
import { finish, isLinking } from '#lib/server/auth/oidc.ts';
import { moveTo, takeStateCookie } from '#lib/server/auth/oidc-http.ts';
import { AppError } from '#lib/server/errors.ts';

export const GET = async ({ cookies, url }) => {
	const state = takeStateCookie(cookies);
	const back = state && isLinking(state) ? '/settings' : '/login';
	try {
		const result = await finish(url, state);
		if (result.linked) return moveTo('/settings?oidc=linked');
		startSession(cookies, result.account.id, url.protocol === 'https:');
		return moveTo(result.next);
	} catch (error) {
		if (!(error instanceof AppError)) throw error;
		return moveTo(`${back}?oidc=${error.code === 'OIDC_UNKNOWN_USER' ? 'unknown' : 'failed'}`);
	}
};
