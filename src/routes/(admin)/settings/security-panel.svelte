<script lang="ts">
	import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser';
	import { Fingerprint, KeyRound, Plus } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { refreshAll } from '$app/navigation';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { formatAgo, formatTime } from '#lib/format.js';
	import { passkeyMessage, postJson } from '#lib/passkey.js';
	import { notify } from '#lib/toast.svelte.js';

	import type { ActionData, PageData } from './$types.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let adding = $state(false);
	let name = $state('');
	let password = $state('');
	let pending = $state(false);
	let message = $state('');
	let changing = $state(false);

	async function add(event: SubmitEvent) {
		event.preventDefault();
		pending = true;
		message = '';
		try {
			const { options } = await postJson<{ options: PublicKeyCredentialCreationOptionsJSON }>('/settings/register', {
				password
			});
			const response = await startRegistration({ optionsJSON: options });
			await postJson('/settings/register', { response, name });
			await refreshAll();
			adding = false;
			name = '';
		} catch (error) {
			message = passkeyMessage(error);
		}
		password = '';
		pending = false;
	}
</script>

	{#if !data.supported}
		<p class="shrink-0 rounded-2xl border border-brand-orange bg-card p-5">
			지금 주소에서는 패스키를 쓸 수 없습니다. 패스키는 <strong>HTTPS 도메인</strong>이나
			<strong>localhost</strong>에서만 동작합니다. IP 주소로 접속 중이라면 설정의 <code>ORIGIN</code>을 도메인이나
			localhost 주소로 바꾸세요.
		</p>
	{/if}

	<section class="flex shrink-0 flex-col gap-3">
		<div class="flex items-baseline gap-2">
			<h2 class="text-base font-bold">패스키</h2>
			<span class="text-xs text-muted-foreground">{data.passkeys.length}개</span>
			{#if data.supported}
				<Button
					size="sm"
					class="ml-auto self-center"
					onclick={() => {
						message = '';
						adding = true;
					}}
				>
					<Plus />패스키 등록
				</Button>
			{/if}
		</div>
		<p class="text-muted-foreground">
			지문, 얼굴, 기기 PIN으로 로그인합니다. 기기를 잃어버릴 때를 위해 비밀번호 로그인은 그대로 남습니다.
		</p>
		{#if form && 'removeMessage' in form}<p class="text-destructive" role="alert">{form.removeMessage}</p>{/if}
		{#if data.passkeys.length}
			<ul class="grid grid-cols-1 gap-2">
				{#each data.passkeys as passkey (passkey.id)}
					<li class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
						<span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10">
							<Fingerprint class="size-5" />
						</span>
						<span class="flex min-w-40 flex-1 flex-col gap-0.5">
							<span class="truncate font-bold" title={passkey.name}>{passkey.name}</span>
							<span class="text-xs text-muted-foreground">
								<span title={formatTime(passkey.created_at)}>{formatAgo(passkey.created_at)} 등록</span>
								· <span title={formatTime(passkey.last_used_at)}>마지막 사용 {formatAgo(passkey.last_used_at)}</span>
							</span>
						</span>
						<form
							method="POST"
							action="?/removePasskey"
							class="ml-auto"
							{@attach enhance(withLoading(async ({ cancel }) => {
								const ok = await askConfirm({ title: `'${passkey.name}' 패스키를 삭제할까요?`, description: '이 패스키로는 더 이상 로그인할 수 없습니다.', action: '삭제', destructive: true });
								if (!ok) cancel();
							}))}
						>
							<input type="hidden" name="id" value={passkey.id} />
							<Button type="submit" size="sm" variant="outline">삭제</Button>
						</form>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground">등록한 패스키가 없습니다.</p>
		{/if}
	</section>

	<section class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
		<span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10">
			<KeyRound class="size-5" />
		</span>
		<div class="flex min-w-40 flex-1 flex-col gap-0.5">
			<h2 class="text-base font-bold">로그인 비밀번호</h2>
			<p class="text-xs text-muted-foreground">바꾸면 다른 기기와 브라우저는 로그아웃됩니다.</p>
		</div>
		<Button size="sm" variant="outline" class="ml-auto" onclick={() => (changing = true)}>비밀번호 변경</Button>
	</section>

<Dialog.Root bind:open={adding}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>패스키 등록</Dialog.Title>
			<Dialog.Description>비밀번호를 확인한 뒤 기기의 안내에 따라 등록합니다.</Dialog.Description>
		</Dialog.Header>
		<form onsubmit={add} class="grid gap-4">
			<div class="grid gap-2">
				<Label for="passkey-name">이름</Label>
				<Input id="passkey-name" bind:value={name} autocomplete="off" placeholder="예: 내 노트북" maxlength={60} required />
			</div>
			<div class="grid gap-2">
				<Label for="passkey-password">비밀번호</Label>
				<Input id="passkey-password" type="password" bind:value={password} autocomplete="current-password" required />
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" disabled={pending} aria-busy={pending}>등록</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={changing}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>비밀번호 변경</Dialog.Title>
			<Dialog.Description>새 비밀번호는 8자 이상입니다. API 키, S3 키, 패스키, OAuth로 연결한 앱은 그대로입니다.</Dialog.Description>
		</Dialog.Header>
		<form
			method="POST"
			action="?/password"
			{@attach enhance(withLoading(() => async ({ result, update }) => {
				await update();
				if (result.type === 'success') {
					changing = false;
					notify('비밀번호를 바꿨습니다.', false);
				}
			}))}
			class="grid gap-4"
		>
			{#each [['current', '지금 비밀번호', 'current-password'], ['next', '새 비밀번호', 'new-password'], ['confirm', '새 비밀번호 확인', 'new-password']] as const as [field, label, autocomplete] (field)}
				<div class="grid gap-2">
					<Label for="password-{field}">{label}</Label>
					<Input id="password-{field}" name={field} type="password" {autocomplete} minlength={field === 'current' ? undefined : 8} required />
				</div>
			{/each}
			{#if form && 'passwordMessage' in form}<p class="text-destructive" role="alert">{form.passwordMessage}</p>{/if}
			<Dialog.Footer>
				<Button type="submit">변경</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
