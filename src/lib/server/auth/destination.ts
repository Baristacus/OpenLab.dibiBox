/** 로그인 뒤에는 관리 화면이나, 로그인하러 오기 전의 OAuth 허용 화면으로만 보낸다. */
export function destination(url: URL) {
	const next = url.searchParams.get('next');
	return next?.startsWith('/oauth/authorize?') ? next : '/databases';
}
