import { notify } from './toast.svelte.js';

/**
 * 클립보드에 글을 넣고 결과를 알림으로 보여 준 뒤, 성공했는지 돌려준다. what은 알림에 적을 값의 이름이다.
 * navigator.clipboard는 HTTPS나 localhost에서만 있어서, 내부 IP에 http로 접속하면 예전 방식을 쓴다.
 */
export async function copyText(text: string, what: string) {
	const copied = await write(text);
	if (copied) notify(`${what} 값이 복사되었습니다.`);
	else notify('복사하지 못했습니다. 직접 선택해서 복사하세요.', true);
	return copied;
}

async function write(text: string) {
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
