<script lang="ts">
	import { Search, UserX } from '@lucide/svelte';
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { formatTime } from '#lib/format.js';
	import { withLoading } from '#lib/pending.svelte.js';

	interface Found {
		login: string;
		createdAt: number;
		rows: number;
		master: boolean;
	}
	let open = $state(false);
	let login = $state('');
	let result = $state<Found | null>(null);
	let message = $state('');
	let done = $state('');
	// 아이디를 고치면 앞에서 찾은 사람은 감춘다.
	let found = $derived(result && result.login === login.trim() ? result : null);

	const show = () => {
		login = '';
		result = null;
		message = '';
		done = '';
		open = true;
	};

	const failed = (data: unknown) => {
		const info = data as { userMessage?: string; message?: string } | undefined;
		return info?.userMessage ?? info?.message ?? '실패했습니다.';
	};

	const find: SubmitFunction = withLoading(() => async ({ result: sent }) => {
		done = '';
		result = null;
		message = '';
		if (sent.type === 'success') result = (sent.data as { foundUser: Found }).foundUser;
		else message = failed(sent.type === 'failure' ? sent.data : undefined);
	});

	const remove: SubmitFunction = withLoading(async ({ formData, cancel }) => {
		const ok = await askConfirm({
			title: `${formData.get('login')} 사용자를 삭제할까요?`,
			description: '이 사용자의 데이터와 키가 모두 지워지며 되돌릴 수 없습니다. 전에 받은 백업에는 남아 있습니다.',
			action: '삭제',
			destructive: true
		});
		if (!ok) return cancel();
		return async ({ result: sent }) => {
			if (sent.type !== 'success') {
				message = failed(sent.type === 'failure' ? sent.data : undefined);
				return;
			}
			done = String((sent.data as { userDeleted: string }).userDeleted);
			login = '';
			result = null;
			message = '';
			// 화면 위의 사용자 수를 다시 읽는다.
			await invalidateAll();
		};
	});
</script>

<section class="flex flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs xl:col-span-3">
	<div class="flex items-center gap-3">
		<span class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10"><UserX class="size-5" /></span>
		<h2 class="text-base font-bold">사용자 삭제</h2>
	</div>
	<p class="text-muted-foreground">탈퇴 요청이나 비밀번호와 복구 키를 모두 잃은 사용자를 지웁니다. 마스터 계정은 지울 수 없습니다.</p>
	<Button size="lg" variant="outline" class="mt-auto h-10 w-full" onclick={show}>사용자 찾기</Button>
</section>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[85dvh] overflow-y-auto">
		<Dialog.Header>
			<Dialog.Title>사용자 삭제</Dialog.Title>
			<Dialog.Description>아이디는 잠겨 저장돼 목록이 없으므로 정확히 입력해 찾으세요.</Dialog.Description>
		</Dialog.Header>
		<form method="POST" action="?/findUser" {@attach enhance(find)} class="flex gap-2">
			<Input name="login" bind:value={login} autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="찾을 아이디 또는 이메일" aria-label="찾을 아이디 또는 이메일" class="h-10" />
			<Button type="submit" size="lg" variant="outline" class="h-10 shrink-0" disabled={!login.trim()}><Search />찾기</Button>
		</form>
		{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
		{#if done}<p role="status">{done} 사용자와 데이터를 삭제했습니다.</p>{/if}
		{#if found}
			<dl class="grid grid-cols-1 gap-3 rounded-xl bg-muted p-4">
				<div><dt class="text-xs text-muted-foreground">아이디</dt><dd class="font-semibold break-all">{found.login}</dd></div>
				<div><dt class="text-xs text-muted-foreground">가입한 때</dt><dd class="font-semibold">{formatTime(found.createdAt)}</dd></div>
				<div><dt class="text-xs text-muted-foreground">데이터</dt><dd class="font-semibold tabular-nums">{found.rows.toLocaleString('ko-KR')}행</dd></div>
			</dl>
			{#if found.master}
				<p class="text-muted-foreground" role="status">마스터 계정은 지울 수 없습니다. 데이터베이스를 삭제하면 함께 지워집니다.</p>
			{:else}
				<form method="POST" action="?/deleteUser" {@attach enhance(remove)}>
					<input type="hidden" name="login" value={found.login} />
					<Button type="submit" variant="destructive" size="lg" class="h-10 w-full"><UserX />이 사용자 삭제</Button>
				</form>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
