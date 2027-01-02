import { redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { readSession } from '#lib/server/auth/index.ts';
import { isRestoring } from '#lib/server/backup.ts';
import { handleOAuth } from '#lib/server/oauth/http.ts';
import { handleS3 } from '#lib/server/s3/http.ts';
import { refuseBody } from '#lib/server/limit.ts';
import { isCrossSiteForm } from '#lib/server/origin.ts';

export const handle: Handle = async ({ event, resolve }) => {
	// 백업에서 복구하는 동안에는 데이터 파일이 바뀌므로 어떤 요청도 받지 않는다.
	if (isRestoring())
		return new Response('백업을 복구하는 중입니다. 잠시 뒤에 다시 시도하세요.', { status: 503, headers: { 'retry-after': '10' } });

	// S3 서명이 있는 요청은 로컬 저장소가 받는다. 서명만 믿으며 로그인 세션은 보지 않는다.
	const s3 = await handleS3(event.request, event.url);
	if (s3) return s3;

	const route = event.route.id;
	const account = route?.startsWith('/(admin)') || route === '/oauth/authorize'
		? readSession(event.cookies, event.url.protocol === 'https:')
		: null;
	const refused = refuseBody(event.request, event.url.pathname, !!account);
	if (refused) return refused;
	// 앱이 직접 부르는 OAuth 주소는 Origin이 없으므로 출처 검사보다 먼저 처리한다.
	const oauth = await handleOAuth(event.request, event.url);
	if (oauth) return oauth;
	if (isCrossSiteForm(event.request, event.url.origin))
		return new Response('다른 출처에서 보낸 폼 요청은 받지 않습니다.', { status: 403 });

	// localhost와 127.0.0.1은 브라우저에게 다른 출처라서, 설정한 주소 하나로 모아야 폼 전송이 된다.
	const host = event.request.headers.get('host') ?? '';
	const signedIn = route?.startsWith('/(admin)') || route === '/oauth/authorize';
	// 로그인 화면과 OIDC 로그인 주소는 로그인 전에도 연다.
	const open = ['/(admin)/login', '/(admin)/login/oidc', '/(admin)/login/oidc/callback'].includes(route ?? '');
	if (signedIn && event.url.hostname === '127.0.0.1' && host.startsWith('localhost:')) {
		redirect(307, event.url.href);
	}
	// 관리 화면은 세션으로, /api는 키로만 확인한다. 폼 액션까지 여기서 한 번에 막는다.
	if (signedIn) {
		event.locals.account = account;
		if (!event.locals.account && !open) {
			const next = route === '/oauth/authorize' ? `?next=${encodeURIComponent(event.url.pathname + event.url.search)}` : '';
			redirect(303, `/login${next}`);
		}
	}
	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	// no-referrer로 두면 브라우저가 일반 폼 전송의 Origin을 null로 보내 CSRF 검사에 걸린다.
	response.headers.set('referrer-policy', 'same-origin');
	return response;
};
