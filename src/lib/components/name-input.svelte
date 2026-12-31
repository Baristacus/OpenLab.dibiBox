<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Input } from '#lib/components/ui/input/index.js';
	import { nameError, type NameKind } from '#lib/names.ts';

	type Props = Omit<ComponentProps<typeof Input>, 'type' | 'files' | 'value' | 'ref'> & {
		kind: NameKind;
		/** 끄면 검사하지 않는다. 로그인 화면처럼 이미 있는 이름을 받을 때 쓴다. */
		check?: boolean;
	};

	let { kind, check = true, ...rest }: Props = $props();
	const uid = $props.id();
	let ref = $state<HTMLElement | null>(null);
	let value = $state('');
	let done = $state(false);
	const message = $derived(check ? nameError(kind, value, done) : '');

	// 문제가 있으면 브라우저가 폼을 보내지 않게 한다. 끝까지 입력한 것으로 보고 판단한다.
	$effect(() => {
		(ref as HTMLInputElement | null)?.setCustomValidity(check ? nameError(kind, value, true) : '');
	});
</script>

<Input
	{...rest}
	bind:ref
	bind:value
	aria-invalid={message ? true : undefined}
	aria-describedby={[rest['aria-describedby'], message && `${uid}-error`].filter(Boolean).join(' ') || undefined}
	oninput={() => (done = false)}
	onblur={() => (done = true)}
	oninvalid={() => (done = true)}
/>
{#if message}<p id="{uid}-error" class="text-xs text-destructive" aria-live="polite">{message}</p>{/if}
