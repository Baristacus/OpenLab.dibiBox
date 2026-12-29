const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const FORM_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'text/ping']);

/**
 * 브라우저가 사전 확인(preflight) 없이 다른 사이트에서 보낼 수 있는 요청인지 본다.
 * SvelteKit의 기본 검사와 같은 규칙이며, OAuth 주소만 예외로 두려고 직접 한다.
 */
export function isCrossSiteForm(request: Request, origin: string) {
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	return MUTATING.has(request.method) && (!type || FORM_TYPES.has(type)) && request.headers.get('origin') !== origin;
}
