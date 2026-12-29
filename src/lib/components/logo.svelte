<script lang="ts">
	import mark from '#lib/assets/favicon.svg';
	import { cn } from '#lib/utils.js';

	let { class: className, markClass = 'size-7' }: { class?: string; markClass?: string } = $props();
</script>

<span class={cn('flex items-center gap-2 font-bold', className)}>
	<img src={mark} alt="" class={markClass} />
	<span><span class="text-wordmark">dibi</span><span class="text-brand-orange">Box</span></span>
</span>
