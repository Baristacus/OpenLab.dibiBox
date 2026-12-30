/*
 * 본문을 읽기 전에 크기로 거절한다. 서버 전체의 상한(BODY_SIZE_LIMIT)은 업로드와 복원 때문에 크게 잡혀 있어,
 * 그대로 두면 로그인하지 않은 요청도 그만큼을 메모리에 올릴 수 있다.
 * 로컬 저장소(S3) 요청은 서명을 먼저 확인하고 흘려서 쓰므로 여기를 거치지 않는다.
 */
const API = 16 * 1024 * 1024;
const OTHER = 64 * 1024;

export function refuseBody(request: Request, pathname: string, signedIn: boolean): Response | null {
	if (signedIn) return null;
	// 크기를 알리지 않는 요청은 미리 거를 수 없다.
	if (request.headers.has('transfer-encoding')) return new Response('Content-Length가 필요합니다.', { status: 411 });
	const max = pathname.startsWith('/api/') ? API : OTHER;
	if (Number(request.headers.get('content-length') ?? 0) > max) return new Response('요청이 너무 큽니다.', { status: 413 });
	return null;
}

/** 요청 크기 상한(BODY_SIZE_LIMIT, 기본 512M). 관리 화면에서 올릴 수 있는 백업 파일의 크기다. */
export function bodyLimit() {
	const match = /^(\d+)([KMG])?$/i.exec(process.env.BODY_SIZE_LIMIT ?? '');
	if (!match) return 512 * 1024 * 1024;
	return Number(match[1]) * 1024 ** ['', 'K', 'M', 'G'].indexOf((match[2] ?? '').toUpperCase());
}
