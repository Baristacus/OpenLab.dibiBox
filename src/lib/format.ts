export const formatTime = (ms: number | null) =>
	ms ? new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }).format(ms) : '—';

export function formatSize(bytes: number) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

const relative = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' });
const units = [
	['year', 31_536_000],
	['month', 2_592_000],
	['day', 86_400],
	['hour', 3_600],
	['minute', 60]
] as const;

/** "3분 전"처럼 짧게 보여 준다. formatTime과 같은 값을 받는다. */
export function formatAgo(value: Parameters<typeof formatTime>[0]) {
	if (value === null || value === undefined) return '없음';
	const seconds = (new Date(value).getTime() - Date.now()) / 1000;
	const unit = units.find(([, size]) => Math.abs(seconds) >= size);
	return unit ? relative.format(Math.round(seconds / unit[1]), unit[0]) : '방금';
}
