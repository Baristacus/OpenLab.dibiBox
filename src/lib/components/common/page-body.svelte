<script lang="ts">
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();
</script>

<!-- 헤더 아래의 본문. 스크롤은 여기에만 생긴다. -->
<div class="flex min-h-0 flex-1 scroll-fade flex-col gap-4 overflow-y-auto bg-muted/40 p-4 md:p-6">
	{@render children()}
</div>
