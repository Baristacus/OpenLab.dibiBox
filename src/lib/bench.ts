/* 성능 측정 결과의 모양과, 결과를 사용자 수로 바꾸는 계산. 서버와 화면이 함께 쓴다. */
import { formatTime } from './format.ts';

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

/** 흔한 서비스의 사용 습관. 읽기만 하는 서비스는 읽기 결과로, 쓰기가 섞이면 섞은 결과로 어림한다. writes는 쓰기 비율(%). */
export const SERVICES: { label: string; habit: string; scenario: ScenarioId; interval: number; queries: number; writes: number }[] = [
	{ label: '개인 프로젝트', habit: '15초마다 화면 하나, 가끔 저장', scenario: 'mixed', interval: 15, queries: 3, writes: 10 },
	{ label: '블로그, 홈페이지', habit: '20초마다 화면 하나, 대부분 읽기', scenario: 'read', interval: 20, queries: 3, writes: 1 },
	{ label: '사내 업무 시스템', habit: '10초마다 화면 하나, 조회와 저장', scenario: 'mixed', interval: 10, queries: 5, writes: 10 },
	{ label: '쇼핑몰', habit: '5초마다 화면 하나, 화면마다 쿼리가 많음', scenario: 'mixed', interval: 5, queries: 8, writes: 10 },
	{ label: '채팅, 실시간 현황판', habit: '2초마다 새로 고침', scenario: 'mixed', interval: 2, queries: 2, writes: 10 }
];

/** 직접 넣는 시험 조건 */
export interface Condition {
	/** 가장 몰릴 때 동시에 쓰는 사람 */
	users: number;
	interval: number;
	queries: number;
	writes: number;
}

export interface ConditionResult {
	at: number;
	cpu?: string;
	cores?: number;
	condition: Condition;
	/** 이 조건에 필요한 초당 요청 */
	required: number;
	/** 같은 쓰기 비율로 잰 초당 최대 처리 */
	max: number;
	/** 필요한 속도 그대로 보낸 결과. 최대치를 넘는 조건은 보내 보지 않는다. */
	target: Omit<Measure, 'id'> | null;
}

export function checkCondition({ users, interval, queries, writes }: Condition) {
	const whole = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
	if (!whole(users, 1, 1_000_000)) return '동시 사용자 수는 1~1,000,000명으로 입력하세요.';
	if (!whole(interval, 1, 3600)) return '화면을 여는 간격은 1~3600초로 입력하세요.';
	if (!whole(queries, 1, 100)) return '화면 하나의 쿼리 수는 1~100개로 입력하세요.';
	if (!whole(writes, 0, 100)) return '쓰기 비율은 0~100%로 입력하세요.';
	return '';
}

export const requiredRate = ({ users, interval, queries }: Condition) => (users * queries) / interval;

/** 여유: 한계의 30% 이하, 주의: 70% 이하, 그 밖이나 실패, 느린 응답, 밀림은 부족. */
export function verdict({ required, max, target }: ConditionResult) {
	const load = max > 0 ? required / max : Infinity;
	if (!target || load > 0.7 || target.failed > 0 || target.p99 > 500 || target.perSecond < required * 0.9) return 'short';
	return load > 0.3 || target.p99 > 100 ? 'caution' : 'ok';
}

export const VERDICTS = {
	ok: { title: '사용할 수 있습니다', advice: '몰리는 순간에도 여유가 있습니다.' },
	caution: { title: '쓸 수는 있지만 주의가 필요합니다', advice: '행사처럼 더 몰리면 느려질 수 있습니다. 서버 사양을 올리거나 쿼리를 줄이는 것을 검토하세요.' },
	short: { title: '이 서버로는 부족합니다', advice: '서버 사양을 올리거나, 쿼리를 줄이거나, 다른 구성을 검토하세요.' }
} as const;

/** 응답 시간을 사람이 느끼는 말로 바꾼다. */
export const feel = (ms: number) => (ms <= 100 ? '바로 뜨는 수준' : ms <= 500 ? '살짝 기다리는 수준' : '느리다고 느끼는 수준');

/** 동시에 쓸 수 있는 사람 수의 어림값. */
export function estimateUsers(result: BenchResult, { interval, queries, ratio }: Assumption, scenario: ScenarioId = 'mixed') {
	const rate = result.measures.find((m) => m.id === scenario)?.perSecond ?? 0;
	if (!(interval > 0 && queries > 0 && ratio > 0)) return 0;
	const users = (rate * Math.min(ratio, 100)) / 100 / (queries / interval);
	// 어림값이라 앞의 두 자리만 남긴다.
	const unit = 10 ** Math.max(0, Math.floor(Math.log10(users || 1)) - 1);
	return Math.floor(users / unit) * unit;
}

const count = (value: number) => value.toLocaleString('ko-KR');
const table = (head: string[], rows: (string | number)[][]) =>
	[head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

/** 내려받는 마크다운. 그대로 공유해도 되게 서버 주소나 계정 이름은 담지 않는다. */
export function benchReport(history: BenchResult[], conditions: ConditionResult[]) {
	const parts = ['# dibiBox 성능 측정 결과'];
	const [latest, ...past] = history;

	if (conditions.length) {
		parts.push(
			'## 내 조건으로 시험',
			table(
				['시험한 때', '서버', '동시 사용자', '화면 간격', '쿼리 수', '저장 비율', '필요(초당)', '최대(초당)', '느린 1%', '실패', '판정'],
				conditions.map((r) => [
					formatTime(r.at),
					r.cpu ? `${r.cpu} ${r.cores}코어` : '-',
					`${count(r.condition.users)}명`,
					`${r.condition.interval}초`,
					r.condition.queries,
					`${r.condition.writes}%`,
					count(Math.ceil(r.required * 10) / 10),
					count(Math.round(r.max)),
					r.target ? `${r.target.p99}ms` : '보내지 않음',
					r.target ? count(r.target.failed) : '-',
					VERDICTS[verdict(r)].title
				])
			)
		);
	}
	if (latest) {
		parts.push(
			'## 서비스별 동시 사용자',
			`${formatTime(latest.at)} · ${latest.cpu} ${latest.cores}코어 · 요청 ${latest.concurrency}개를 동시에`,
			table(
				['서비스', '가정한 사용 습관', '동시 사용자'],
				SERVICES.map((s) => [s.label, s.habit, `약 ${count(estimateUsers(latest, { ...s, ratio: DEFAULT_ASSUMPTION.ratio }, s.scenario))}명`])
			),
			'## 측정한 수치',
			table(
				['요청', '초당 처리', '응답 시간(중간)', '느린 1%', '실패'],
				latest.measures.map((m) => [
					SCENARIOS.find((s) => s.id === m.id)?.label ?? m.id,
					`${count(m.perSecond)}건`,
					`${m.median}ms`,
					`${m.p99}ms`,
					count(m.failed)
				])
			)
		);
	}
	if (past.length) {
		parts.push(
			'## 지난 결과(초당 처리)',
			table(
				['측정한 때', '서버', ...SCENARIOS.map((s) => s.label)],
				past.map((r) => [formatTime(r.at), `${r.cpu} ${r.cores}코어`, ...r.measures.map((m) => `${count(m.perSecond)}건`)])
			)
		);
	}
	parts.push(
		'## 읽을 때 주의',
		[
			'- "동시 사용자"는 가장 몰리는 순간에 쓰고 있는 사람입니다. 직원 수나 하루 방문자 수가 아닙니다.',
			`- 서비스별 인원은 측정한 한계의 ${DEFAULT_ASSUMPTION.ratio}%만 쓴다고 보고 어림한 값입니다.`,
			'- dibiBox의 가벼운 시험 쿼리를 서버 안에서 보낸 결과입니다. 복잡한 쿼리를 쓰거나 네트워크를 거치면 이보다 느립니다.'
		].join('\n')
	);
	return parts.join('\n\n') + '\n';
}
