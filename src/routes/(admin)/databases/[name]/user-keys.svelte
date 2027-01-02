<script lang="ts">
	import { KeyRound, Plus } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '$app/forms';
	import { copyText } from '#lib/clipboard.js';
	import SecretField from '#lib/components/secret-field.svelte';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { withLoading } from '#lib/pending.svelte.js';
	import { formatAgo, formatTime } from '#lib/format.js';

	const uid = $props.id();
	interface UserKey {
		id: string;
		label: string;
		write: boolean;
		createdAt: number;
		lastUsedAt: number | null;
		expiresAt: number | null;
		revealable: boolean;
	}
	let { database }: { database: string } = $props();
	// 마스터 인증은 이 화면에 있는 동안만 기억한다.
	let master: { login: string; password: string } | null = null;
	let keys = $state<UserKey[] | null>(null);
	let dialog = $state<'auth' | 'issue' | null>(null);
	let message = $state('');
	let key = $state('');
	let copied = $state(false);

	const open = (next: 'auth' | 'issue') => {
		message = '';
		dialog = next;
	};

	const send: SubmitFunction = withLoading(async ({ formData, cancel }) => {
		const intent = formData.get('intent');
		if (intent === 'revoke') {
			const ok = await askConfirm({ title: '이 MCP용 키를 폐기할까요?', description: '지금 키는 바로 못 쓰게 됩니다.', action: '폐기', destructive: true });
			if (!ok) return cancel();
		}
		if (intent === 'reissue') {
			const ok = await askConfirm({ title: '이 MCP용 키를 재발급할까요?', description: '지금 키는 바로 못 쓰게 됩니다.', action: '재발급', destructive: true });
			if (!ok) return cancel();
		}
		const used = master ?? { login: String(formData.get('login')), password: String(formData.get('password')) };
		formData.set('login', used.login);
		formData.set('password', used.password);
		return async ({ result }) => {
			message = '';
			if (result.type !== 'success') {
				message = result.type === 'failure' ? String(result.data?.message ?? '실패했습니다.') : '실패했습니다.';
				// 비밀번호가 바뀌었으면 기억한 인증을 버리고 다시 받는다.
				if (result.type === 'failure' && result.status === 401) {
					master = null;
					keys = null;
				}
				return;
			}
			const data = result.data as { userKey?: string; userKeys: UserKey[] };
			master = used;
			keys = data.userKeys;
			key = data.userKey ?? '';
			copied = false;
			dialog = null;
		};
	});
</script>

<section class="flex shrink-0 flex-col gap-3">
	<div class="flex items-center justify-between gap-2">
		<div class="flex items-baseline gap-2">
			<h2 class="text-base font-bold">MCP용 키</h2>
			{#if keys}<span class="text-xs text-muted-foreground">{keys.length}개</span>{/if}
		</div>
		{#if keys}<Button size="sm" onclick={() => open('issue')}><Plus />키 발급</Button>{/if}
	</div>
	<p class="text-xs text-muted-foreground">Claude에 연결할 때 사용합니다.</p>
	{#if message && !dialog}<p class="text-destructive" role="alert">{message}</p>{/if}

	{#if key}
		<Card.Root class="shrink-0 border-brand-orange">
			<Card.Header>
				<Card.Title>새 키</Card.Title>
				<Card.Description>AI 도구의 설정에 옮겨 두세요. 나중에는 아래 목록에서 마스터 계정을 확인하고 다시 볼 수 있습니다.</Card.Description>
			</Card.Header>
			<Card.Content class="flex flex-wrap items-center gap-2">
				<code class="rounded bg-muted px-2 py-1 text-sm break-all">{key}</code>
				<Button size="sm" variant="outline" onclick={async () => (copied = await copyText(key, 'MCP용 키'))}>{copied ? '복사됨' : '복사'}</Button>
			</Card.Content>
		</Card.Root>
	{/if}

	{#if !keys}
		<div class="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground">
			<p>마스터 계정을 인증하면 키가 보입니다.</p>
			<Button size="sm" onclick={() => open('auth')}>인증</Button>
		</div>
	{:else if keys.length}
		<ul class="grid grid-cols-1 gap-2">
			{#each keys as item (item.id)}
				<li class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
					<span class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10"><KeyRound class="size-5" /></span>
					<span class="flex min-w-40 flex-1 flex-col gap-0.5">
						<span class="flex items-center gap-2">
							<span class="truncate font-bold">{item.label || '이름 없음'}</span>
							<Badge variant={item.write ? 'default' : 'secondary'}>{item.write ? '읽기 및 쓰기' : '읽기'}</Badge>
						</span>
						<span class="text-xs text-muted-foreground">
							<code>dbxk_{item.id.slice(0, 6)}••••</code> ·
							<span title={formatTime(item.createdAt)}>{formatAgo(item.createdAt)} 발급</span>
							· <span title={formatTime(item.lastUsedAt)}>마지막 사용 {formatAgo(item.lastUsedAt)}</span>
							{#if item.expiresAt}· {formatTime(item.expiresAt)} 만료{/if}
						</span>
					</span>
					<span class="ml-auto flex gap-2">
						{#each [['reissue', '재발급'], ['revoke', '폐기']] as [intent, text] (intent)}
							<form method="POST" action="?/userKey" {@attach enhance(send)}>
								<input type="hidden" name="intent" value={intent} />
								<input type="hidden" name="id" value={item.id} />
								<Button type="submit" size="sm" variant="outline">{text}</Button>
							</form>
						{/each}
					</span>
					<div class="w-full">
						{#if item.revealable}
							<SecretField url="/databases/{database}/mcp-key" id={item.id} what="MCP용 키" master />
						{:else}
							<p class="text-xs text-muted-foreground">예전에 발급한 키는 다시 볼 수 없습니다. 재발급하면 볼 수 있습니다.</p>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground">쓰고 있는 키가 없습니다. '키 발급'으로 만드세요.</p>
	{/if}
</section>

<Dialog.Root open={dialog !== null} onOpenChange={(value) => !value && (dialog = null)}>
	<Dialog.Content class="max-h-[85dvh] overflow-y-auto">
		<Dialog.Header>
			<Dialog.Title>{dialog === 'issue' ? 'MCP용 키 발급' : '마스터 인증'}</Dialog.Title>
			<Dialog.Description>
				{dialog === 'issue' ? '발급한 키는 목록에서 마스터 계정을 확인하고 다시 볼 수 있습니다.' : '암호 DB를 만들 때 정한 마스터 아이디와 비밀번호를 넣습니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<form method="POST" action="?/userKey" {@attach enhance(send)} class="grid gap-4">
			<input type="hidden" name="intent" value={dialog === 'issue' ? 'issue' : 'list'} />
			{#if dialog === 'issue'}
				<div class="grid gap-2">
					<Label for="{uid}-label">이름</Label>
					<Input id="{uid}-label" name="label" autocomplete="off" maxlength={100} placeholder="예: 내 노트북" />
				</div>
				<div class="grid gap-2">
					<Label for="{uid}-permission">권한</Label>
					<NativeSelect.Root id="{uid}-permission" name="permission" autocomplete="off" class="w-full">
						<NativeSelect.Option value="ro">읽기</NativeSelect.Option>
						<NativeSelect.Option value="rw">읽기 및 쓰기</NativeSelect.Option>
					</NativeSelect.Root>
				</div>
			{:else}
				<div class="grid gap-2">
					<Label for="{uid}-login">마스터 아이디 또는 이메일</Label>
					<NameInput kind="login" id="{uid}-login" name="login" autocomplete="off" autocapitalize="none" required />
				</div>
				<div class="grid gap-2">
					<Label for="{uid}-password">마스터 비밀번호</Label>
					<Input id="{uid}-password" name="password" type="password" autocomplete="off" required />
				</div>
			{/if}
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit">{dialog === 'issue' ? '발급' : '인증'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
