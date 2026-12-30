<script lang="ts">
	import './layout.css';
	import ConfirmDialog from '#lib/components/common/confirm-dialog.svelte';
	import Toaster from '#lib/components/common/toaster.svelte';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}
<Toaster />
<ConfirmDialog />
