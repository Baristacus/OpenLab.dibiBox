/* 성능 측정 결과의 모양과, 결과를 사용자 수로 바꾸는 계산. 서버와 화면이 함께 쓴다. */
export const SCENARIOS = [
	{ id: 'read', label: '읽기' },
	{ id: 'write', label: '쓰기' },
	{ id: 'mixed', label: '읽기 9 : 쓰기 1' }
] as const;

export type ScenarioId = (typeof SCENARIOS)[number]['id'];

export interface Measure {
	id: ScenarioId;
	/** 초당 처리한 요청 */
	perSecond: number;
	/** 응답 시간(밀리초)의 중간값과 느린 1% */
	median: number;
	p99: number;
	failed: number;
}

export interface BenchResult {
	at: number;
	seconds: number;
	concurrency: number;
	cpu: string;
	cores: number;
	measures: Measure[];
}

export interface Assumption {
	/** 한 사람이 몇 초마다 화면 하나를 여는가 */
	interval: number;
	/** 화면 하나가 보내는 쿼리 수 */
	queries: number;
	/** 한계의 몇 %까지만 쓸 것인가 */
	ratio: number;
}

export const DEFAULT_ASSUMPTION: Assumption = { interval: 10, queries: 5, ratio: 30 };

/** 동시에 쓸 수 있는 사람 수의 어림값. 읽기 9 : 쓰기 1의 결과를 기준으로 한다. */
export function estimateUsers(result: BenchResult, { interval, queries, ratio }: Assumption) {
	const rate = result.measures.find((m) => m.id === 'mixed')?.perSecond ?? 0;
	if (!(interval > 0 && queries > 0 && ratio > 0)) return 0;
	const users = (rate * Math.min(ratio, 100)) / 100 / (queries / interval);
	// 어림값이라 앞의 두 자리만 남긴다.
	const unit = 10 ** Math.max(0, Math.floor(Math.log10(users || 1)) - 1);
	return Math.floor(users / unit) * unit;
}
