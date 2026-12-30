<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import * as Sidebar from '#lib/components/ui/sidebar/index.js';
	import { guideLink, sections, settingsLink } from '#lib/nav.js';

	let {
		title,
		description,
		crumb,
		actions
	}: {
		title: string;
		description?: string;
		/** 하위 화면의 이름. 타이틀 뒤에 경로로 덧붙인다. */
		crumb?: string;
		/** 헤더 오른쪽 버튼. 새로 만드는 버튼을 여기에 둔다. */
		actions?: Snippet;
	} = $props();

	// 사이드바 메뉴와 같은 아이콘을 쓴다.
	const Icon = $derived([...sections, guideLink, settingsLink].find((link) => page.url.pathname.startsWith(link.href))?.icon);
</script>

<svelte:head>
	<title>{crumb ? `${crumb} · ` : ''}{title} · dibiBox</title>
</svelte:head>

<header class="flex h-12 shrink-0 items-center gap-2 border-b px-4 md:px-6">
	<Sidebar.Trigger class="md:hidden" aria-label="메뉴 열기" />
	{#if Icon}
		<Icon class="size-4 shrink-0 text-muted-foreground" />
	{/if}
	<h1 class="shrink-0 font-semibold">{title}</h1>
	{#if crumb}
		<span class="text-muted-foreground">&gt;</span>
		<span class="truncate">{crumb}</span>
	{/if}
	{#if description}
		<p class="hidden truncate border-l pl-2 text-muted-foreground sm:block">{description}</p>
	{/if}
	{#if actions}
		<div class="ml-auto flex shrink-0 gap-2">{@render actions()}</div>
	{/if}
</header>
