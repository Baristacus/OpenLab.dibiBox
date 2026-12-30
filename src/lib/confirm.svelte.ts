/*
 * 브라우저의 confirm() 대신 쓰는 확인 대화상자. 화면에는 confirm-dialog.svelte 하나만 둔다.
 * use:enhance의 제출 함수는 기다려 주므로 `if (!(await askConfirm(...))) cancel();`로 쓴다.
 */
export interface Question {
	title: string;
	description?: string;
	/** 확인 버튼의 글자 */
	action: string;
	/** 되돌릴 수 없는 일이면 확인 버튼을 빨갛게 한다. */
	destructive?: boolean;
}

export const confirmation = $state<{ open: boolean; question: Question }>({ open: false, question: { title: '', action: '' } });

let resolve: ((answer: boolean) => void) | undefined;

export function askConfirm(question: Question) {
	resolve?.(false);
	confirmation.question = question;
	confirmation.open = true;
	return new Promise<boolean>((done) => (resolve = done));
}

export function answerConfirm(answer: boolean) {
	confirmation.open = false;
	resolve?.(answer);
	resolve = undefined;
}
