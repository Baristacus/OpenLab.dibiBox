<!-- 성능 측정 결과의 내려받기와 초기화. 결과 카드와 섞이지 않게 탭 줄의 오른쪽에 둔다. -->
<script lang="ts">
	import { Download, RotateCcw } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { benchReport } from '#lib/bench.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { withLoading } from '#lib/pending.svelte.js';

	import type { PageData } from './$types.js';

	let { data }: { data: PageData } = $props();
	const empty = $derived(!data.benchHistory.length && !data.conditionHistory.length);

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
</script>

<div class="ml-auto flex gap-2">
	<Button size="sm" variant="outline" onclick={download} disabled={empty}><Download />결과 내려받기</Button>
	<form
		method="POST"
		action="?tab=bench&/resetBench"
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
		<Button type="submit" size="sm" variant="outline" disabled={empty || data.bench.running}><RotateCcw />기록 초기화</Button>
	</form>
</div>
