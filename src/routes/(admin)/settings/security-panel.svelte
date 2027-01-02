<script lang="ts">
	import { Copy, Fingerprint, KeyRound } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { withLoading } from '#lib/pending.svelte.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { copyText } from '#lib/clipboard.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { formatAgo, formatTime } from '#lib/format.js';
	import { notify } from '#lib/toast.svelte.js';

	import type { ActionData, PageData } from './$types.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let linking = $state(false);
	let changing = $state(false);
	const result = $derived(page.url.searchParams.get('oidc'));

	$effect(() => {
		if (form && 'oidcMessage' in form) linking = true;
	});
</script>

	{#if result === 'linked' && data.oidc}
		<p class="shrink-0 rounded-2xl border bg-card p-5" role="status">OIDC 로그인을 연결했습니다.</p>
	{:else if result === 'failed'}
		<p class="shrink-0 rounded-2xl border border-destructive bg-card p-5 text-destructive" role="alert">
			OIDC 로그인에 실패해 연결하지 않았습니다. Client ID, Client Secret, Callback URL을 확인하세요.
		</p>
	{/if}

	<section class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
		<span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10">
			<Fingerprint class="size-5" />
		</span>
		<div class="flex min-w-40 flex-1 flex-col gap-0.5">
			<h2 class="text-base font-bold">OIDC 로그인</h2>
			{#if data.oidc}
				<p class="text-xs break-all text-muted-foreground">
					{data.oidc.user_name} · {data.oidc.issuer} ·
					<span title={formatTime(data.oidc.last_used_at)}>마지막 사용 {formatAgo(data.oidc.last_used_at)}</span>
				</p>
			{:else}
				<p class="text-xs text-muted-foreground">Pocket ID 같은 OIDC 서버로 로그인합니다. 비밀번호 로그인은 그대로 남습니다.</p>
			{/if}
		</div>
		{#if data.oidc}
			<form
				method="POST"
				action="?/unlinkOidc"
				class="ml-auto"
				{@attach enhance(withLoading(async ({ cancel }) => {
					const ok = await askConfirm({ title: 'OIDC 로그인 연결을 해제할까요?', description: '이후에는 비밀번호로 로그인합니다.', action: '해제', destructive: true });
					if (!ok) cancel();
				}))}
			>
				<Button type="submit" size="sm" variant="outline">연결 해제</Button>
			</form>
		{:else}
			<Button size="sm" variant="outline" class="ml-auto" onclick={() => (linking = true)}>OIDC 연결</Button>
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

<Dialog.Root bind:open={linking}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>OIDC 연결</Dialog.Title>
			<Dialog.Description>
				OIDC 서버에 아래 Callback URL로 클라이언트를 만든 뒤 값을 넣으세요. 그 서버에 로그인하면 연결이 끝납니다.
			</Dialog.Description>
		</Dialog.Header>
		<!-- 다른 사이트로 이동하므로 enhance를 쓰지 않는다. -->
		<form method="POST" action="?/linkOidc" class="grid gap-4">
			<div class="grid gap-2">
				<Label for="oidc-callback">Callback URL</Label>
				<div class="flex gap-2">
					<Input id="oidc-callback" value={data.oidcCallback} readonly />
					<Button type="button" variant="outline" size="icon" onclick={() => copyText(data.oidcCallback, 'Callback URL')} aria-label="Callback URL 복사">
						<Copy />
					</Button>
				</div>
			</div>
			<div class="grid gap-2">
				<Label for="oidc-issuer">Issuer URL</Label>
				<Input id="oidc-issuer" name="issuer" type="url" autocomplete="off" placeholder="https://id.example.com" value={form && 'issuer' in form ? form.issuer : ''} required />
			</div>
			<div class="grid gap-2">
				<Label for="oidc-client">Client ID</Label>
				<Input id="oidc-client" name="clientId" autocomplete="off" autocapitalize="none" value={form && 'clientId' in form ? form.clientId : ''} required />
			</div>
			<div class="grid gap-2">
				<Label for="oidc-secret">Client Secret</Label>
				<Input id="oidc-secret" name="clientSecret" type="password" autocomplete="off" required />
			</div>
			<div class="grid gap-2">
				<Label for="oidc-password">dibiBox 비밀번호</Label>
				<Input id="oidc-password" name="password" type="password" autocomplete="current-password" required />
			</div>
			{#if form && 'oidcMessage' in form}<p class="text-destructive" role="alert">{form.oidcMessage}</p>{/if}
			<Dialog.Footer>
				<Button type="submit">연결</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={changing}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>비밀번호 변경</Dialog.Title>
			<Dialog.Description>새 비밀번호는 8자 이상입니다. API 키, S3 키, OIDC 연결, OAuth로 연결한 앱은 그대로입니다.</Dialog.Description>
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
