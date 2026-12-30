<script lang="ts">
	import { Gauge } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { DEFAULT_ASSUMPTION, estimateUsers, SCENARIOS } from '#lib/bench.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { formatTime } from '#lib/format.js';
	import { withLoading } from '#lib/pending.svelte.js';

	import type { ActionData, PageData } from './$types.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	let interval = $state(DEFAULT_ASSUMPTION.interval);
	let queries = $state(DEFAULT_ASSUMPTION.queries);
	let ratio = $state(DEFAULT_ASSUMPTION.ratio);

	const latest = $derived(data.benchHistory[0]);
	const users = $derived(latest ? estimateUsers(latest, { interval, queries, ratio }) : 0);
	const label = (id: string) => SCENARIOS.find((s) => s.id === id)?.label ?? id;
	const count = (value: number) => value.toLocaleString('ko-KR');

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
		임시 데이터베이스를 만들어 읽기, 쓰기, 섞은 요청을 30초 가까이 보내고 지웁니다. 내 데이터는 건드리지 않습니다.
		측정하는 동안에는 <strong>운영 중인 서비스가 느려질 수 있고</strong>, 백업과 복구를 할 수 없습니다.
	</p>
	{#if form && 'benchMessage' in form}<p class="text-destructive" role="alert">{form.benchMessage}</p>{/if}
	{#if data.bench.error}<p class="text-destructive" role="alert">{data.bench.error}</p>{/if}
	{#if data.bench.running}
		<p role="status">측정 중입니다: {data.bench.step} ({data.bench.done}/{data.bench.total})</p>
		<progress class="h-2 w-full accent-primary" value={data.bench.done} max={data.bench.total}></progress>
	{/if}
	<form
		method="POST"
		action="?tab=bench&/bench"
		{@attach enhance(withLoading(async ({ cancel }) => {
			const ok = await askConfirm({
				title: '성능을 측정할까요?',
				description: '30초 가까이 서버가 바빠져, 운영 중인 서비스의 응답이 느려질 수 있습니다.',
				action: '측정 시작'
			});
			if (!ok) cancel();
		}))}
	>
		<Button type="submit" size="lg" class="h-10 w-full" disabled={data.bench.running}><Gauge />측정 시작</Button>
	</form>
</section>

{#if latest}
	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">최근 결과</h2>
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
	</section>

	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">몇 명까지 쓸 수 있을까</h2>
		<p class="text-muted-foreground">내 프로젝트에 맞게 값을 바꾸세요. "읽기 9 : 쓰기 1" 결과로 어림합니다.</p>
		<div class="grid gap-3 sm:grid-cols-3">
			<div class="grid gap-2">
				<Label for="bench-interval">한 사람이 화면을 여는 간격(초)</Label>
				<Input id="bench-interval" type="number" min="1" bind:value={interval} />
			</div>
			<div class="grid gap-2">
				<Label for="bench-queries">화면 하나의 쿼리 수</Label>
				<Input id="bench-queries" type="number" min="1" bind:value={queries} />
			</div>
			<div class="grid gap-2">
				<Label for="bench-ratio">한계의 몇 %까지 쓸지</Label>
				<Input id="bench-ratio" type="number" min="1" max="100" bind:value={ratio} />
			</div>
		</div>
		<p class="text-lg" role="status">동시에 쓰는 사람 <strong>약 {count(users)}명</strong></p>
		<ul class="list-disc pl-5 text-muted-foreground">
			<li>하루 방문자 수가 아니라 <strong>가장 몰리는 순간</strong>을 보세요. 방문자가 적어도 한꺼번에 몰리면 느려질 수 있습니다.</li>
			<li>"동시"는 지금 이 순간 쓰는 사람입니다. 직원 수나 가입자 수는 보통 이보다 많아도 됩니다.</li>
			<li>한계를 넘으면 느려지고 일부 요청이 실패합니다. 실패한 저장은 들어가지 않으니 앱에서 다시 시도하게 하세요.</li>
			<li>서버 안에서 잰 값이라 네트워크와 연결에 드는 시간은 빠집니다. 실제로는 더 낮습니다.</li>
			<li>1만 행에서 20행을 읽는 가벼운 쿼리로 쟀습니다. 복잡한 쿼리나 인덱스 없는 검색은 훨씬 느립니다.</li>
			<li>쓰기는 사양을 올려도 크게 늘지 않습니다. 쓰기가 밀리면 데이터베이스를 나누거나 다른 DB를 검토하세요.</li>
		</ul>
	</section>
{/if}

{#if data.benchHistory.length > 1}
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
