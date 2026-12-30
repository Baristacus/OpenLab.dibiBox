<script lang="ts">
	import { CircleCheck, CircleX } from '@lucide/svelte';
	import { fly } from 'svelte/transition';
	import { toast } from '#lib/toast.svelte.js';
</script>

<!-- 화면 읽기 프로그램이 읽을 수 있게 알림이 없을 때도 영역은 남겨 둔다. -->
<div class="pointer-events-none fixed top-4 right-4 left-4 z-100 flex justify-end" role="status">
	{#if toast.message}
		<p
			class="flex items-center gap-2 rounded-xl bg-brand-navy px-4 py-3 text-sm font-bold text-white shadow-lg ring-1 ring-white/10"
			transition:fly={{ y: -12, duration: 150 }}
		>
			{#if toast.failed}<CircleX class="size-4 text-destructive" />{:else}<CircleCheck class="size-4 text-brand-orange" />{/if}
			{toast.message}
		</p>
	{/if}
</div>
