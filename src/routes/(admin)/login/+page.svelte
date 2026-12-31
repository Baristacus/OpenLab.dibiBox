<script lang="ts">
	import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
	import { Fingerprint } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { page } from '$app/state';
	import NameInput from '#lib/components/name-input.svelte';
	import Logo from '#lib/components/logo.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { passkeyMessage, postJson } from '#lib/passkey.js';

	let { data, form } = $props();
	let pending = $state(false);
	let passkeyError = $state('');
	let nameValid = $state(false);

	async function loginWithPasskey() {
		pending = true;
		passkeyError = '';
		// 로그인 뒤 돌아갈 곳(next)은 주소에 실려 있다.
		const endpoint = `/login/passkey${page.url.search}`;
		try {
			const { options } = await postJson<{ options: PublicKeyCredentialRequestOptionsJSON }>(endpoint, {});
			const response = await startAuthentication({ optionsJSON: options });
			const { location } = await postJson<{ location: string }>(endpoint, { response });
			window.location.assign(location);
		} catch (error) {
			passkeyError = passkeyMessage(error);
			pending = false;
		}
	}
</script>

<svelte:head><title>{data.setup ? '처음 설정' : '로그인'} · dibiBox</title></svelte:head>

<main class="flex min-h-svh items-center justify-center p-4">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<Logo class="justify-center gap-3 text-xl tracking-wider" markClass="size-9" />
		<div class="rounded-xl border bg-card p-6 shadow-sm">
			{#if page.url.searchParams.has('restored')}
				<p class="mb-4 rounded-lg bg-muted p-3" role="status">백업에서 복구했습니다. 백업할 때의 비밀번호로 로그인하세요.</p>
			{/if}
			<p class="mb-4 text-muted-foreground">
				{data.setup ? '처음 쓰는 계정을 만듭니다. 계정 이름은 데이터베이스 주소에 들어갑니다.' : '관리 화면에 로그인합니다.'}
			</p>
		<form method="POST" {@attach enhance(withLoading())} class="grid gap-4">
			<div class="grid gap-2">
				<Label for="name">계정 이름</Label>
				<NameInput
					kind="account"
					check={data.setup}
					bind:valid={nameValid}
					id="name"
					name="name"
					autocomplete="username"
					autocapitalize="none"
					placeholder={data.setup ? 'hong-gil-dong' : undefined}
					aria-describedby={data.setup ? 'name-rule' : undefined}
					required
				/>
				{#if data.setup}
					<p id="name-rule" class="text-xs text-muted-foreground">영문 소문자, 숫자, 하이픈(-)으로 39자까지 씁니다. 만든 뒤에는 바꿀 수 없습니다.</p>
				{/if}
			</div>
			<div class="grid gap-2">
				<Label for="password">비밀번호</Label>
				<Input
					id="password"
					name="password"
					type="password"
					autocomplete={data.setup ? 'new-password' : 'current-password'}
					minlength={data.setup ? 8 : undefined}
					required
				/>
			</div>
			{#if data.setup}
				<div class="grid gap-2">
					<Label for="confirm">비밀번호 확인</Label>
					<Input id="confirm" name="confirm" type="password" autocomplete="new-password" required />
				</div>
			{/if}
			{#if form?.message}<p class="text-sm text-destructive" role="alert">{form.message}</p>{/if}
			<Button type="submit" disabled={data.setup && !nameValid}>{data.setup ? '계정 만들기' : '로그인'}</Button>
		</form>
			{#if data.passkey}
				<div class="mt-4 grid gap-2 border-t pt-4">
					<Button variant="outline" disabled={pending} aria-busy={pending} onclick={loginWithPasskey}><Fingerprint />패스키로 로그인</Button>
					{#if passkeyError}<p class="text-sm text-destructive" role="alert">{passkeyError}</p>{/if}
				</div>
			{/if}
		</div>
	</div>
</main>
