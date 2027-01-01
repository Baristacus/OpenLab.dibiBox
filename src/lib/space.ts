import { formatSize } from './format.js';

/** 버킷 사용량을 한 줄로 적는다. disk는 dibiBox에 저장하는 버킷만 알 수 있다. */
export function usageLine(used: number, max: number | null, disk: { free: number; total: number } | null) {
	// 디스크가 버킷의 남은 용량보다 적게 남았거나 제한이 없으면 디스크가 실제 한도다.
	const byDisk = disk !== null && (max === null || disk.free < max - used);
	const total = byDisk ? used + disk.free : max;
	if (total === null) return { text: `${formatSize(used)} 사용 / 용량 제한 없음`, high: false };
	const percent = total ? (used / total) * 100 : 100;
	const shown = used > 0 && percent < 1 ? '1% 미만' : `${Math.floor(percent)}%`;
	return {
		text: `${byDisk ? '디스크 ' : ''}${formatSize(total)} 중 ${formatSize(used)} 사용 / ${shown} 사용중`,
		high: byDisk ? disk.free < disk.total * 0.1 : percent >= 90
	};
}
