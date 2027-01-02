import type { Cookies } from '@sveltejs/kit';

const COOKIE = 'dibibox_oidc';

/** 제공자에게서 돌아오는 이동은 다른 사이트에서 시작하므로 lax여야 쿠키가 실린다. */
export function setStateCookie(cookies: Cookies, state: string, url: URL) {
	cookies.set(COOKIE, state, { path: '/login/oidc', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 600 });
}

export function takeStateCookie(cookies: Cookies) {
	const state = cookies.get(COOKIE);
	cookies.delete(COOKIE, { path: '/login/oidc' });
	return state;
}

/**
 * 리다이렉트 대신 페이지를 한 번 거쳐 옮긴다. 제공자에서 시작한 이동이 이어지는 동안에는
 * strict인 로그인 쿠키가 실리지 않아, 바로 리다이렉트하면 로그인 화면으로 되돌아간다.
 */
export function moveTo(path: string) {
	const safe = path.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
	return new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${safe}">`, {
		headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
	});
}
