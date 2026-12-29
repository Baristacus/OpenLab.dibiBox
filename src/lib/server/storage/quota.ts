/** 화면에서 받은 값. 비어 있거나 0이면 제한 없음(null)이다. */
export function quotaInput(value: FormDataEntryValue | null, unit: number) {
	const text = String(value ?? '').trim();
	return !text || Number(text) === 0 ? null : Math.round(Number(text) * unit);
}
