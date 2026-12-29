import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { readSession } from '#lib/server/auth/index.ts';

export const handle: Handle = async ({ event, resolve }) => {
	const route = event.route.id;
	// localhost와 127.0.0.1은 브라우저에게 다른 출처라서, 설정한 주소 하나로 모아야 폼 전송이 된다.
	const host = event.request.headers.get('host') ?? '';
	if (route?.startsWith('/(admin)') && event.url.hostname === '127.0.0.1' && host.startsWith('localhost:')) {
		redirect(307, event.url.href);
	}
	// 관리 화면은 세션으로, /api는 키로만 확인한다. 폼 액션까지 여기서 한 번에 막는다.
	if (route?.startsWith('/(admin)')) {
		event.locals.account = readSession(event.cookies, event.url.protocol === 'https:');
		if (!event.locals.account && route !== '/(admin)/login') redirect(303, '/login');
	}
	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	// no-referrer로 두면 브라우저가 일반 폼 전송의 Origin을 null로 보내 CSRF 검사에 걸린다.
	response.headers.set('referrer-policy', 'same-origin');
	return response;
};
