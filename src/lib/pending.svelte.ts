import type { SubmitFunction } from '$app/forms';

/* 서버의 답을 기다리는 폼이 있으면 위쪽 막대를 보여 주고, 누른 버튼에는 회전 표시를 한다. */
export const pending = $state({ count: 0 });

/** enhance에 넘기는 함수를 감싼다. 확인 대화상자에서 취소하면 아무것도 표시하지 않는다. */
export function withLoading(inner?: SubmitFunction): SubmitFunction {
	return async (input) => {
		let cancelled = false;
		const after = await inner?.({
			...input,
			cancel: () => {
				cancelled = true;
				input.cancel();
			}
		});
		if (cancelled) return;

		const button = input.submitter as HTMLButtonElement | null;
		const disabled = button?.disabled ?? false;
		pending.count++;
		if (button) {
			button.disabled = true;
			button.setAttribute('aria-busy', 'true');
		}
		return async (options) => {
			try {
				await (after ? after(options) : options.update());
			} finally {
				pending.count--;
				if (button) {
					button.disabled = disabled;
					button.removeAttribute('aria-busy');
				}
			}
		};
	};
}
