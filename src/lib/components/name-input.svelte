<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Input } from '#lib/components/ui/input/index.js';
	import { nameError, type NameKind } from '#lib/names.ts';

	type Props = Omit<ComponentProps<typeof Input>, 'type' | 'files' | 'value' | 'ref'> & {
		kind: NameKind;
		/** 끄면 검사하지 않는다. 로그인 화면처럼 이미 있는 이름을 받을 때 쓴다. */
		check?: boolean;
		/** 보낼 수 있는 이름인지 알려 준다. 만들기 버튼을 끄고 켜는 데 쓴다. */
		valid?: boolean;
		value?: string;
	};

	let { kind, check = true, valid = $bindable(false), value = $bindable(''), ...rest }: Props = $props();
	const uid = $props.id();
	let ref = $state<HTMLElement | null>(null);
	let done = $state(false);
	const message = $derived(check ? nameError(kind, value, done) : '');

	// 끝까지 입력한 것으로 본 판단. 버튼을 끄고, 문제가 있으면 브라우저도 폼을 보내지 않게 한다.
	const problem = $derived(check ? nameError(kind, value, true) : '');
	$effect(() => {
		valid = !check || (value !== '' && !problem);
		(ref as HTMLInputElement | null)?.setCustomValidity(problem);
	});

	// 버튼이 꺼진 이유가 보이도록, 입력을 잠시 멈추면 늦게 알리는 문제도 보여 준다.
	$effect(() => {
		if (!value) return;
		const timer = setTimeout(() => (done = true), 1000);
		return () => clearTimeout(timer);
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
/>
{#if message}<p id="{uid}-error" class="text-xs text-destructive" aria-live="polite">{message}</p>{/if}
