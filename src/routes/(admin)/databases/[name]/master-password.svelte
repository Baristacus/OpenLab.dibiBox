<script lang="ts">
	import { KeyRound } from '@lucide/svelte';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$app/forms';
	import { copyText } from '#lib/clipboard.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import { Label } from '#lib/components/ui/label/index.js';
	import { withLoading } from '#lib/pending.svelte.js';

	const uid = $props.id();
	let open = $state(false);
	let message = $state('');
	/** 바꾼 뒤 한 번만 보여 주는 새 복구 키 */
	let recoveryKey = $state('');
	let copied = $state(false);

	const show = () => {
		message = '';
		recoveryKey = '';
		copied = false;
		open = true;
	};
	// 새 복구 키가 떠 있는 동안에는 실수로 닫히지 않게 한다.
	const keep = (event: Event) => recoveryKey && event.preventDefault();

	const send: SubmitFunction = withLoading(async () => {
		return async ({ result }) => {
			if (result.type !== 'success') {
				message = result.type === 'failure' ? String(result.data?.message ?? '실패했습니다.') : '실패했습니다.';
				return;
			}
			message = '';
			recoveryKey = String(result.data?.recoveryKey);
		};
	});
</script>

<section class="flex flex-col gap-4 xl:col-span-3 rounded-2xl border bg-card p-5 shadow-xs">
	<div class="flex items-center gap-3">
		<span class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10"><KeyRound class="size-5" /></span>
		<h2 class="text-base font-bold">마스터 비밀번호</h2>
	</div>
	<p class="text-muted-foreground">복구 키로 마스터 계정의 비밀번호를 새로 정합니다. 데이터와 MCP용 키는 그대로입니다.</p>
	<Button size="lg" variant="outline" class="mt-auto h-10 w-full" onclick={show}>비밀번호 변경</Button>
</section>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[85dvh] overflow-y-auto" showCloseButton={!recoveryKey} onInteractOutside={keep} onEscapeKeydown={keep}>
		{#if recoveryKey}
			<Dialog.Header>
				<Dialog.Title>새 복구 키를 보관하세요</Dialog.Title>
				<Dialog.Description>지금 한 번만 보여 줍니다. 이전 복구 키는 더 이상 쓸 수 없습니다.</Dialog.Description>
			</Dialog.Header>
			<code class="rounded-lg bg-muted p-3 text-sm break-all">{recoveryKey}</code>
			<Dialog.Footer>
				<Button variant="outline" onclick={async () => (copied = await copyText(recoveryKey, '복구 키'))}>{copied ? '복사됨' : '복사'}</Button>
				<Button onclick={() => (open = false)}>보관했습니다</Button>
			</Dialog.Footer>
		{:else}
			<Dialog.Header>
				<Dialog.Title>마스터 비밀번호 변경</Dialog.Title>
				<Dialog.Description>암호 DB를 만들 때 받은 복구 키가 필요합니다.</Dialog.Description>
			</Dialog.Header>
			<form method="POST" action="?/masterPassword" {@attach enhance(send)} class="grid gap-4">
				<div class="grid gap-2">
					<Label for="{uid}-login">마스터 아이디 또는 이메일</Label>
					<NameInput kind="login" id="{uid}-login" name="login" autocomplete="off" autocapitalize="none" required />
				</div>
				<div class="grid gap-2">
					<Label for="{uid}-recovery">복구 키</Label>
					<Input id="{uid}-recovery" name="recoveryKey" autocomplete="off" autocapitalize="none" spellcheck="false" required />
				</div>
				<div class="grid gap-2">
					<Label for="{uid}-password">새 비밀번호</Label>
					<Input id="{uid}-password" name="password" type="password" autocomplete="new-password" required />
				</div>
				<div class="grid gap-2">
					<Label for="{uid}-confirm">새 비밀번호 확인</Label>
					<Input id="{uid}-confirm" name="confirm" type="password" autocomplete="new-password" required />
				</div>
				{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
				<Dialog.Footer>
					<Button type="submit">변경</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
