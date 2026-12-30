/** 화면 오른쪽 위에 잠깐 보이는 알림. 한 번에 하나만 보이며 새 알림이 앞의 것을 바꾼다. */
export const toast = $state({ message: '', failed: false });

let timer: ReturnType<typeof setTimeout>;

export function notify(message: string, failed = false) {
	clearTimeout(timer);
	toast.message = message;
	toast.failed = failed;
	timer = setTimeout(() => (toast.message = ''), failed ? 4000 : 2000);
}
