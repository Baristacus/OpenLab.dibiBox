/**
 * 클립보드에 글을 넣고 성공했는지 돌려준다.
 * navigator.clipboard는 HTTPS나 localhost에서만 있어서, 내부 IP에 http로 접속하면 예전 방식을 쓴다.
 */
export async function copyText(text: string) {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		const area = document.createElement('textarea');
		area.value = text;
		area.readOnly = true;
		area.className = 'fixed -left-full';
		document.body.append(area);
		area.select();
		const copied = document.execCommand('copy');
		area.remove();
		return copied;
	}
}
