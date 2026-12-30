<script lang="ts">
	import { Download, Gauge } from '@lucide/svelte';
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { benchReport, DEFAULT_ASSUMPTION, estimateUsers, feel, SCENARIOS, SERVICES, verdict, VERDICTS } from '#lib/bench.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { formatTime } from '#lib/format.js';
	import { withLoading } from '#lib/pending.svelte.js';

	import type { ActionData, PageData } from './$types.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// 마지막으로 시험한 조건을 채워 둔다. 처음에는 목록 첫 번째 서비스의 습관에 100명.
	const last = untrack(() => data.conditionHistory[0]?.condition);
	let mode = $state('general');
	let users = $state(last?.users ?? 100);
	let interval = $state(last?.interval ?? SERVICES[0].interval);
	let queries = $state(last?.queries ?? SERVICES[0].queries);
	let writes = $state(last?.writes ?? SERVICES[0].writes);

	// 값이 어느 예시와도 맞지 않거나 "기타"를 고르면 "기타"로 본다.
	let other = $state(false);
	const picked = $derived(
		other ? '' : (SERVICES.find((s) => s.interval === interval && s.queries === queries && s.writes === writes)?.label ?? '')
	);

	const tried = $derived(data.conditionHistory[0]);
	const judged = $derived(tried ? verdict(tried) : null);
	const tone = { ok: 'border-emerald-500', caution: 'border-brand-orange', short: 'border-destructive' };
	const latest = $derived(data.benchHistory[0]);
	const label = (id: string) => SCENARIOS.find((s) => s.id === id)?.label ?? id;
	const mixed = $derived(latest?.measures.find((m) => m.id === 'mixed'));
	const count = (value: number) => value.toLocaleString('ko-KR');

	function download() {
		const url = URL.createObjectURL(new Blob([benchReport(data.benchHistory, data.conditionHistory)], { type: 'text/markdown' }));
		const now = new Date();
		const two = (n: number) => String(n).padStart(2, '0');
		const link = document.createElement('a');
		link.href = url;
		link.download = `dibibox-benchmark-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.md`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}

	const confirmStart = (seconds: number) =>
		askConfirm({
			title: '성능을 측정할까요?',
			description: `약 ${seconds}초 정도 소요되며, 그동안 운영 중인 서비스의 응답이 느려질 수 있습니다.`,
			action: '측정 시작'
		});

	// 측정하는 동안에는 진행 상황을 1초마다 다시 읽는다.
	$effect(() => {
		if (!data.bench.running) return;
		const timer = setInterval(refreshAll, 1000);
		return () => clearInterval(timer);
	});
</script>

<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
	<h2 class="text-base font-bold">이 서버의 성능 측정</h2>
	<p class="text-muted-foreground">
		임시 데이터베이스를 만들어 요청을 보내고 지웁니다. 내 데이터는 건드리지 않습니다.
		측정하는 동안에는 <strong>운영 중인 서비스가 느려질 수 있고</strong>, 백업과 복구를 할 수 없습니다.
	</p>
	{#if form && 'benchMessage' in form}<p class="text-destructive" role="alert">{form.benchMessage}</p>{/if}
	{#if data.bench.error}<p class="text-destructive" role="alert">{data.bench.error}</p>{/if}
	{#if data.bench.running}
		<p role="status">측정 중입니다: {data.bench.step} ({data.bench.done}/{data.bench.total})</p>
		<progress class="h-2 w-full accent-primary" value={data.bench.done} max={data.bench.total}></progress>
	{/if}

	<Tabs.Root bind:value={mode} class="gap-3">
		<Tabs.List>
			<Tabs.Trigger value="general" class="px-3">일반 측정</Tabs.Trigger>
			<Tabs.Trigger value="condition" class="px-3">내 조건으로 시험</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="general" class="flex flex-col gap-3">
			<p>읽기, 쓰기, 섞은 요청의 최대치를 재고, 서비스 종류별로 몇 명까지 쓸 수 있는지 보여 줍니다. 약 30초 정도 소요됩니다.</p>
			<form
				method="POST"
				action="?tab=bench&/bench"
				{@attach enhance(withLoading(async ({ cancel }) => {
					if (!(await confirmStart(30))) cancel();
				}))}
			>
				<Button type="submit" size="lg" class="h-10 w-full" disabled={data.bench.running}><Gauge />측정 시작</Button>
			</form>
		</Tabs.Content>
		<Tabs.Content value="condition" class="flex flex-col gap-3">
			<p>가장 몰릴 때의 인원을 넣으면 그 속도 그대로 요청을 보내 보고, 써도 되는지 알려 줍니다. 약 20초 정도 소요됩니다.</p>
			<div class="flex flex-wrap items-center gap-2">
				<span class="text-muted-foreground">서비스 종류</span>
				{#each SERVICES as service (service.label)}
					<Button
						size="sm"
						variant={picked === service.label ? 'default' : 'outline'}
						onclick={() => {
							other = false;
							({ interval, queries, writes } = service);
						}}
					>
						{service.label}
					</Button>
				{/each}
				<Button
					size="sm"
					variant={picked ? 'outline' : 'default'}
					onclick={() => {
						other = true;
						document.getElementById('bench-users')?.focus();
					}}
				>
					기타
				</Button>
			</div>
			<form
				method="POST"
				action="?tab=bench&/condition"
				class="flex flex-col gap-3"
				{@attach enhance(withLoading(async ({ cancel }) => {
					if (!(await confirmStart(20))) return cancel();
					// 넣은 조건은 지우지 않는다.
					return ({ update }) => update({ reset: false });
				}))}
			>
				<div class="grid gap-3 sm:grid-cols-4">
					<div class="grid gap-2">
						<Label for="bench-users">가장 몰릴 때 동시 사용자(명)</Label>
						<Input id="bench-users" name="users" type="number" min="1" max="1000000" required bind:value={users} />
					</div>
					<div class="grid gap-2">
						<Label for="bench-interval">한 사람이 화면을 여는 간격(초)</Label>
						<Input id="bench-interval" name="interval" type="number" min="1" max="3600" required bind:value={interval} />
					</div>
					<div class="grid gap-2">
						<Label for="bench-queries">화면 하나의 쿼리 수</Label>
						<Input id="bench-queries" name="queries" type="number" min="1" max="100" required bind:value={queries} />
					</div>
					<div class="grid gap-2">
						<Label for="bench-writes">그중 저장·수정 비율(%)</Label>
						<Input id="bench-writes" name="writes" type="number" min="0" max="100" required bind:value={writes} />
					</div>
				</div>
				<Button type="submit" size="lg" class="h-10 w-full" disabled={data.bench.running}><Gauge />이 조건으로 시험</Button>
			</form>
		</Tabs.Content>
	</Tabs.Root>
</section>

{#if mode === 'condition' && tried && judged}
	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border-2 bg-card p-5 shadow-xs {tone[judged]}">
		<h2 class="text-lg font-bold" role="status">{VERDICTS[judged].title}</h2>
		<p>
			동시 {count(tried.condition.users)}명이 {tried.condition.interval}초마다 쿼리 {tried.condition.queries}개(저장·수정 {tried.condition.writes}%)를
			보내면 <strong>초당 {count(Math.ceil(tried.required * 10) / 10)}건</strong>이 필요합니다. 이 서버의 최대치는 초당 {count(Math.round(tried.max))}건으로,
			{tried.required > tried.max ? '필요한 양이 최대치를 넘습니다.' : `한계의 ${Math.max(1, Math.round((tried.required / tried.max) * 100))}%를 씁니다.`}
		</p>
		{#if tried.target}
			<p>
				그 속도로 보냈을 때 100개 중 99개는 {tried.target.p99}ms 안에 응답했고({feel(tried.target.p99)}), 실패는 {count(tried.target.failed)}건입니다.
			</p>
		{/if}
		<p>{VERDICTS[judged].advice}</p>
		<p class="text-muted-foreground">
			{formatTime(tried.at)}에 시험했습니다. dibiBox의 가벼운 시험 쿼리를 서버 안에서 보낸 결과라, 복잡한 쿼리를 쓰거나 네트워크를 거치면 이보다 느립니다.
		</p>
	</section>
{/if}

{#if mode === 'condition' && data.conditionHistory.length > 1}
	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">지난 시험</h2>
		<div class="overflow-hidden rounded-xl border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/50">
						<Table.Head class="pl-4">시험한 때</Table.Head>
						<Table.Head>조건</Table.Head>
						<Table.Head class="text-right">필요(초당)</Table.Head>
						<Table.Head class="pr-4">판정</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each data.conditionHistory.slice(1) as past (past.at)}
						<Table.Row>
							<Table.Cell class="pl-4">{formatTime(past.at)}</Table.Cell>
							<Table.Cell class="text-muted-foreground">
								{count(past.condition.users)}명 · {past.condition.interval}초 · 쿼리 {past.condition.queries}개 · 저장 {past.condition.writes}%
							</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{count(Math.ceil(past.required * 10) / 10)}건</Table.Cell>
							<Table.Cell class="pr-4 font-bold">{VERDICTS[verdict(past)].title}</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
	</section>
{/if}

{#if mode === 'general' && latest}
	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">그래서 몇 명까지 쓸 수 있나</h2>
		<p class="text-lg" role="status">
			일반적인 업무 화면이라면 <strong>동시에 약 {count(estimateUsers(latest, DEFAULT_ASSUMPTION))}명</strong>까지 여유 있게 쓸 수 있습니다.
		</p>
		<div class="overflow-hidden rounded-xl border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/50">
						<Table.Head class="pl-4">서비스</Table.Head>
						<Table.Head>가정한 사용 습관</Table.Head>
						<Table.Head class="pr-4 text-right">동시 사용자</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each SERVICES as service (service.label)}
						<Table.Row>
							<Table.Cell class="pl-4 font-bold">{service.label}</Table.Cell>
							<Table.Cell class="text-muted-foreground">{service.habit}</Table.Cell>
							<Table.Cell class="pr-4 text-right tabular-nums">
								약 {count(estimateUsers(latest, { ...service, ratio: DEFAULT_ASSUMPTION.ratio }, service.scenario))}명
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
		<ul class="list-disc pl-5 text-muted-foreground">
			<li>"동시"는 지금 이 순간 쓰는 사람입니다. 직원 수나 하루 방문자 수는 보통 이보다 훨씬 많아도 됩니다.</li>
			<li>가장 몰리는 순간의 인원이 이 수보다 적으면 괜찮고, 가까워지면 서버 사양이나 구성을 검토하세요.</li>
			<li>측정한 한계의 {DEFAULT_ASSUMPTION.ratio}%만 쓴다고 보고 계산했습니다. 네트워크 시간은 빠졌고, 복잡한 쿼리를 쓰면 훨씬 적어집니다.</li>
			<li>한계를 넘으면 느려지고 일부 요청이 실패합니다. 실패한 저장은 들어가지 않으니 앱에서 다시 시도하게 하세요.</li>
			<li>쓰기가 밀리면 사양을 올려도 크게 늘지 않습니다. 데이터베이스를 나누거나 다른 DB를 검토하세요.</li>
		</ul>
	</section>

	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">측정한 수치</h2>
		<p class="text-muted-foreground">{formatTime(latest.at)} · {latest.cpu} {latest.cores}코어 · 요청 {latest.concurrency}개를 동시에</p>
		<div class="overflow-hidden rounded-xl border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/50">
						<Table.Head class="pl-4">요청</Table.Head>
						<Table.Head class="text-right">초당 처리</Table.Head>
						<Table.Head class="text-right">응답 시간(중간)</Table.Head>
						<Table.Head class="text-right">느린 1%</Table.Head>
						<Table.Head class="pr-4 text-right">실패</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each latest.measures as measure (measure.id)}
						<Table.Row>
							<Table.Cell class="pl-4 font-bold">{label(measure.id)}</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{count(measure.perSecond)}건</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{measure.median}ms</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{measure.p99}ms</Table.Cell>
							<Table.Cell class="pr-4 text-right tabular-nums">{count(measure.failed)}</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
		{#if mixed}
			<p class="text-muted-foreground">
				요청 {latest.concurrency}개가 한꺼번에 몰려도 100개 중 99개는 {mixed.p99}ms 안에 응답했습니다. <strong>{feel(mixed.p99)}</strong>입니다.
			</p>
		{/if}
	</section>
{/if}

{#if mode === 'general' && data.benchHistory.length > 1}
	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">지난 결과</h2>
		<div class="overflow-hidden rounded-xl border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/50">
						<Table.Head class="pl-4">측정한 때</Table.Head>
						{#each SCENARIOS as scenario (scenario.id)}<Table.Head class="text-right">{scenario.label}</Table.Head>{/each}
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each data.benchHistory.slice(1) as result (result.at)}
						<Table.Row>
							<Table.Cell class="pl-4">{formatTime(result.at)}</Table.Cell>
							{#each result.measures as measure (measure.id)}<Table.Cell class="text-right tabular-nums">{count(measure.perSecond)}건</Table.Cell>{/each}
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
	</section>
{/if}

{#if data.benchHistory.length || data.conditionHistory.length}
	<div class="flex shrink-0 flex-col gap-3">
		<Button size="lg" class="h-10 w-full" onclick={download}><Download />결과 내려받기 (마크다운)</Button>
		<form
			method="POST"
			action="?tab=bench&/resetBench"
			class="self-end"
			{@attach enhance(withLoading(async ({ cancel }) => {
				const ok = await askConfirm({
					title: '측정 기록을 모두 지울까요?',
					description: '일반 측정과 내 조건 시험의 결과가 모두 사라집니다.',
					action: '초기화',
					destructive: true
				});
				if (!ok) cancel();
			}))}
		>
			<Button type="submit" size="sm" variant="outline" disabled={data.bench.running}>기록 초기화</Button>
		</form>
	</div>
{/if}
