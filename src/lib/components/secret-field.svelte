<script lang="ts">
	import { Check, Copy, Eye, EyeOff } from '@lucide/svelte';
	import { copyText } from '#lib/clipboard.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import { Label } from '#lib/components/ui/label/index.js';
	import { notify } from '#lib/toast.svelte.js';

	/** 가려 둔 비밀값. 보거나 복사할 때 서버에서 받아 오며, 필요하면 비밀번호를 묻는다. */
	let { url, id, what, master = false }: { url: string; id: string; what: string; /** 암호 DB의 마스터 아이디와 비밀번호를 묻는다. */ master?: boolean } = $props();
	const uid = $props.id();
	// 받아 온 값. 가리면 지운다.
	let secret = $state('');
	let shown = $state(false);
	let copied = $state(false);
	let busy = $state(false);
	let asking = $state<'show' | 'copy' | null>(null);
	let login = $state('');
	let password = $state('');
	let message = $state('');

	async function run(action: 'show' | 'copy') {
		if (!secret) {
			busy = true;
			try {
				const response = await fetch(url, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(master ? { id, login, password } : { id, password })
				});
				const data = await response.json().catch(() => null);
				if (data?.code === 'PASSWORD_REQUIRED') {
					asking = action;
					return;
				}
				if (!response.ok || !data?.secret) {
					message = data?.message ?? '값을 가져오지 못했습니다.';
					if (!asking) notify(message, true);
					return;
				}
				secret = data.secret;
			} catch {
				notify('서버에 연결하지 못했습니다.', true);
				return;
			} finally {
				busy = false;
			}
		}
		asking = null;
		login = password = '';
		message = '';
		if (action === 'show') shown = true;
		// 기다린 뒤에는 복사를 막는 브라우저가 있다. 그때는 값을 보여 주어 다시 누르거나 직접 고를 수 있게 한다.
		else if (await copyText(secret, what)) {
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} else shown = true;
	}

	function hide() {
		shown = false;
		secret = '';
	}
</script>

<div class="flex min-w-0 items-center gap-2">
	<div class="flex min-w-0 flex-1 items-center gap-1 rounded-lg bg-muted py-0.5 pr-0.5 pl-3">
		<code class="min-w-0 flex-1 text-xs break-all">{shown ? secret : '••••••••••••••••••••••••'}</code>
		<Button size="icon-sm" variant="ghost" disabled={busy} aria-label={shown ? `${what} 가리기` : `${what} 보기`} onclick={() => (shown ? hide() : run('show'))}>
			{#if shown}<EyeOff />{:else}<Eye />{/if}
		</Button>
	</div>
	<Button size="sm" variant="outline" disabled={busy} onclick={() => run('copy')}>
		{#if copied}<Check />{:else}<Copy />{/if}복사
	</Button>
</div>

<Dialog.Root
	open={asking !== null}
	onOpenChange={(open) => {
		if (!open) {
			asking = null;
			login = password = '';
			message = '';
		}
	}}
>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{master ? '마스터 확인' : 'dibiBox 비밀번호 확인'}</Dialog.Title>
			<Dialog.Description>
				{master ? '키를 보려면 마스터 아이디와 비밀번호를 한 번 더 입력하세요.' : '키를 보려면 dibiBox에 로그인할 때 쓰는 비밀번호를 입력하세요. 확인하면 5분 동안 다시 묻지 않습니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<form
			class="grid gap-4"
			onsubmit={(event) => {
				event.preventDefault();
				if (asking) run(asking);
			}}
		>
			{#if master}
				<div class="grid gap-2">
					<Label for="{uid}-login">마스터 아이디 또는 이메일</Label>
					<NameInput kind="login" id="{uid}-login" autocomplete="off" autocapitalize="none" bind:value={login} required />
				</div>
			{/if}
			<div class="grid gap-2">
				<Label for="{uid}-password">{master ? '마스터 비밀번호' : 'dibiBox 비밀번호'}</Label>
				<Input id="{uid}-password" type="password" autocomplete={master ? 'off' : 'current-password'} bind:value={password} required />
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" disabled={busy || !password || (master && !login)}>확인</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
