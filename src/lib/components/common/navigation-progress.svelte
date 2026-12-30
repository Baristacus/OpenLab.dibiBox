<script lang="ts">
	import { LoaderCircle } from '@lucide/svelte';
	import { navigating } from '$app/state';
	import { pending } from '#lib/pending.svelte.js';

	/*
	 * 기다리는 동안의 표시. 금방 끝나면 아무것도 보이지 않는다.
	 * 위쪽 막대는 화면 이동과 폼 전송이 조금 늦어지면, 본문을 덮는 회전 표시는 다른 화면으로의 이동이 오래 걸릴 때만 보인다.
	 */
	const busy = $derived(!!navigating.to || pending.count > 0);
	const routeChange = $derived(!!navigating.to && navigating.from?.route.id !== navigating.to.route.id);

	let bar = $state(false);
	let overlay = $state(false);

	$effect(() => {
		if (!busy) return;
		const timer = setTimeout(() => (bar = true), 150);
		return () => {
			clearTimeout(timer);
			bar = false;
		};
	});

	$effect(() => {
		if (!routeChange) return;
		const timer = setTimeout(() => (overlay = true), 700);
		return () => {
			clearTimeout(timer);
			overlay = false;
		};
	});
</script>

{#if bar}
	<div aria-hidden="true" class="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-brand-orange/20">
		<div class="progress-bar h-full w-1/3 bg-brand-orange motion-reduce:w-full motion-reduce:opacity-50"></div>
	</div>
{/if}
{#if overlay}
	<!-- 헤더(48px) 아래의 본문만 덮고, 누르는 것은 막지 않는다. -->
	<div aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-12 bottom-0 z-30 flex items-center justify-center bg-background/50">
		<LoaderCircle class="size-7 animate-spin text-brand-orange motion-reduce:animate-none" />
	</div>
{/if}

<style>
	@keyframes progress-slide {
		from {
			transform: translateX(-100%);
		}
		to {
			transform: translateX(300%);
		}
	}
	.progress-bar {
		animation: progress-slide 1.1s ease-in-out infinite;
	}
	@media (prefers-reduced-motion: reduce) {
		.progress-bar {
			animation: none;
		}
	}
</style>
