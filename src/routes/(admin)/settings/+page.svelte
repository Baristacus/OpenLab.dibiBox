<script lang="ts">
	import { Archive, Gauge, ShieldCheck } from '@lucide/svelte';
	import { page } from '$app/state';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import BackupPanel from './backup-panel.svelte';
	import BenchActions from './bench-actions.svelte';
	import BenchPanel from './bench-panel.svelte';
	import SecurityPanel from './security-panel.svelte';

	let { data, form } = $props();
	// ?tab=backup 처럼 주소로 탭을 바로 연다. 화면에서 고른 탭은 주소가 바뀌기 전까지 유지한다.
	const asked = $derived(['backup', 'bench'].find((name) => name === page.url.searchParams.get('tab')) ?? 'security');
	let tab = $derived(asked);
</script>

<PageHeader title="설정" description="로그인 방법, 서버 백업, 성능 측정" />

<PageBody>
	<Tabs.Root bind:value={tab} class="gap-4">
		<div class="flex flex-wrap items-center gap-2">
			<Tabs.List>
				<Tabs.Trigger value="security" class="px-3"><ShieldCheck />보안</Tabs.Trigger>
				<Tabs.Trigger value="backup" class="px-3"><Archive />백업</Tabs.Trigger>
				<Tabs.Trigger value="bench" class="px-3"><Gauge />성능 측정</Tabs.Trigger>
			</Tabs.List>
			{#if tab === 'bench'}
				<BenchActions {data} />
			{/if}
		</div>
		<Tabs.Content value="security" class="flex flex-col gap-4">
			<SecurityPanel {data} {form} />
		</Tabs.Content>
		<Tabs.Content value="backup" class="flex flex-col gap-4">
			<BackupPanel {data} {form} />
		</Tabs.Content>
		<Tabs.Content value="bench" class="flex flex-col gap-4">
			<BenchPanel {data} {form} />
		</Tabs.Content>
	</Tabs.Root>
</PageBody>
