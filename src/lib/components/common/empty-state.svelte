<script lang="ts">
	import type { Component, Snippet } from 'svelte';

	let {
		icon: Icon,
		message,
		children
	}: { icon: Component<{ class?: string }>; message: string; children?: Snippet } = $props();
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-muted-foreground">
	<Icon class="size-10" />
	<span>{message}</span>
	{@render children?.()}
</div>
