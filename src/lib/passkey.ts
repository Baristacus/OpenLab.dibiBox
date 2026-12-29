/** 패스키 주소에 JSON을 보내고, 실패하면 서버의 안내를 오류로 던진다. */
export async function postJson<T>(url: string, body: unknown): Promise<T> {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const data = await response.json().catch(() => null);
	if (!response.ok || !data) throw new Error(data?.message ?? '요청을 처리하지 못했습니다.');
	return data;
}

/** 사용자가 창을 닫은 것은 안내를 다르게 한다. */
export function passkeyMessage(error: unknown) {
	const name = (error as Error).name;
	if (name === 'NotAllowedError' || name === 'AbortError') return '취소했거나 시간이 지났습니다.';
	if (name === 'InvalidStateError') return '이 기기에는 이미 등록한 패스키가 있습니다.';
	return (error as Error).message;
}
