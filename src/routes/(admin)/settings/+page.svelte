<script lang="ts">
	import { Archive, ShieldCheck } from '@lucide/svelte';
	import { page } from '$app/state';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import BackupPanel from './backup-panel.svelte';
	import SecurityPanel from './security-panel.svelte';

	let { data, form } = $props();
	// ?tab=backup 으로 백업 탭을 바로 연다. 화면에서 고른 탭은 주소가 바뀌기 전까지 유지한다.
	const asked = $derived(page.url.searchParams.get('tab') === 'backup' ? 'backup' : 'security');
	let tab = $derived(asked);
</script>

<PageHeader title="설정" description="로그인 방법과 서버 백업" />

<PageBody>
	<Tabs.Root bind:value={tab} class="gap-4">
		<Tabs.List>
			<Tabs.Trigger value="security" class="px-3"><ShieldCheck />보안</Tabs.Trigger>
			<Tabs.Trigger value="backup" class="px-3"><Archive />백업</Tabs.Trigger>
		</Tabs.List>
		<Tabs.Content value="security" class="flex flex-col gap-4">
			<SecurityPanel {data} {form} />
		</Tabs.Content>
		<Tabs.Content value="backup" class="flex flex-col gap-4">
			<BackupPanel {data} {form} />
		</Tabs.Content>
	</Tabs.Root>
</PageBody>
