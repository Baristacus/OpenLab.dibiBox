import { redirect } from '@sveltejs/kit';
import { destination } from '#lib/server/auth/destination.ts';
import { startLogin } from '#lib/server/auth/oidc.ts';
import { setStateCookie } from '#lib/server/auth/oidc-http.ts';
import { AppError } from '#lib/server/errors.ts';

export const GET = async ({ cookies, url }) => {
	const started = await startLogin(url, destination(url)).catch((error) => {
		if (error instanceof AppError) return null;
		throw error;
	});
	if (!started) redirect(303, '/login?oidc=unreachable');
	setStateCookie(cookies, started.state, url);
	// 밖으로 보내는 곳은 연결해 둔 OIDC 서버뿐이다.
	redirect(303, started.location, { external: [new URL(started.location).origin] });
};
