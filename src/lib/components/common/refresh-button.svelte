<script lang="ts">
	import { RefreshCw } from '@lucide/svelte';
	import { refreshAll } from '$app/navigation';
	import { Button } from '#lib/components/ui/button/index.js';

	let busy = $state(false);
	async function refresh() {
		busy = true;
		try {
			await refreshAll();
		} finally {
			busy = false;
		}
	}
</script>

<Button size="icon-sm" variant="outline" class="shrink-0" aria-label="새로고침" title="새로고침" disabled={busy} onclick={refresh}>
	<RefreshCw class={busy ? 'animate-spin' : ''} />
</Button>
