<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Check, Copy, KeyRound, Plug, Plus, Download } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { page } from '$app/state';
	import { copyText } from '#lib/clipboard.js';
	import SecretField from '#lib/components/secret-field.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import { formatAgo, formatTime } from '#lib/format.js';
	import type { KeyRecord } from '#lib/server/keys/index.ts';
	import type { Grant } from '#lib/server/oauth/index.ts';

	let {
		database,
		account,
		keys,
		grants,
		vault = false,
		show = 'all',
		form,
		children
	}: {
		database: string;
		account: string;
		keys: KeyRecord[];
		/** OAuth 로그인으로 연결한 앱. */
		grants: Grant[];
		/** 암호 DB면 OAuth 연결은 보이지 않는다. */
		vault?: boolean;
		/** 암호 DB는 키가 서로 달라 'keys'(API 키)와 'mcp'(MCP 연결) 탭에 나눠 보인다. */
		show?: 'all' | 'keys' | 'mcp';
		/** 키 액션의 결과. 새 키 원문이나 오류 안내가 담긴다. */
		form: { key?: string; message?: string } | null;
		/** MCP 연결 안내 아래에 넣는 내용. */
		children?: Snippet;
	} = $props();
	let copied = $state(false);

	async function copy(key: string) {
		copied = await copyText(key, '새 API 키');
	}
	let method = $state('oauth');
	const command = $derived.by(() => {
		// 암호 DB는 MCP용 키로만 연결한다.
		if (vault)
			return `claude mcp add --transport http ${database} ${page.url.origin}/api/${account}/${database}/mcp --header "Authorization: Bearer $DIBIBOX_KEY"`;
		const base = `claude mcp add --transport http ${database} ${page.url.origin}/api/${account}/${database}/mcp`;
		return method === 'oauth' ? base : `${base} --header "Authorization: Bearer $DIBIBOX_KEY"`;
	});
	// 복사한 뒤 방식을 바꾸면 '복사됨' 표시가 저절로 풀린다.
	let copiedCommand = $state('');
	const active = $derived(keys.filter((k) => !k.revoked_at));
	const revoked = $derived(keys.filter((k) => k.revoked_at));
	const panel = 'rounded-2xl border bg-card p-5 shadow-xs';
	const row = 'flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs';
	const tile = 'flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10';
	const blank = 'rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground';
	let issuing = $state(false);
	const reset = () => {
		copied = false;
	};
	// 발급하면 창을 닫아 새 키가 바로 보이게 한다.
	const issue = () => {
		reset();
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			await update();
			if (result.type === 'success') issuing = false;
		};
	};
</script>

{#if show === 'keys'}
<!-- MCP 연결은 다른 탭에 있다. -->
{:else if vault}
<section class={[panel, 'flex shrink-0 flex-col gap-3']}>
	<h2 class="text-base font-bold">MCP 연결</h2>
	<div class="flex items-center gap-2 rounded-lg bg-muted py-2 pr-2 pl-3">
		<code class="min-w-0 flex-1 text-xs break-all">{command}</code>
		<Button
			size="icon-sm"
			variant="ghost"
			aria-label="연결 명령 복사"
			onclick={async () => {
				if (await copyText(command, '연결 명령')) copiedCommand = command;
			}}
		>
			{#if copiedCommand === command}<Check />{:else}<Copy />{/if}
		</Button>
	</div>
	<p class="text-xs text-muted-foreground">
		아래에서 발급한 <strong>MCP용 키</strong>를 <code>DIBIBOX_KEY</code> 환경 변수에 넣고 실행합니다. API 키 탭의 키로는 MCP에 연결할 수 없습니다.
		조회한 내용은 연결한 AI 서비스로 전달됩니다.
	</p>
</section>
{:else}
<section class={[panel, 'flex shrink-0 flex-col gap-3']}>
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h2 class="text-base font-bold">MCP 연결</h2>
		<Tabs.Root bind:value={method}>
			<Tabs.List>
				<Tabs.Trigger value="oauth">OAuth 로그인</Tabs.Trigger>
				<Tabs.Trigger value="key">API 키</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>
	</div>
	<div class="flex items-center gap-2 rounded-lg bg-muted py-2 pr-2 pl-3">
		<code class="min-w-0 flex-1 text-xs break-all">{command}</code>
		<Button
			size="icon-sm"
			variant="ghost"
			aria-label="연결 명령 복사"
			onclick={async () => {
				if (await copyText(command, '연결 명령')) copiedCommand = command;
			}}
		>
			{#if copiedCommand === command}<Check />{:else}<Copy />{/if}
		</Button>
	</div>
	<p class="text-xs text-muted-foreground">
		{#if method === 'oauth'}
			Claude Code에서 실행한 뒤 <code>/mcp</code>에서 로그인합니다. 허용한 앱은 아래 '연결한 앱'에 보입니다.
		{:else}
			아래에서 발급한 키를 <code>DIBIBOX_KEY</code> 환경 변수에 넣고 실행합니다.
		{/if}
	</p>
	<div class="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
		<p class="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
			연결하면 사용 안내가 함께 전달됩니다. 프로젝트에 스킬로 넣으려면 파일을 받아
			<code class="break-all">.claude/skills/dibibox-{database}/SKILL.md</code>에 두세요. 키는 들어 있지 않습니다.
		</p>
		<Button size="sm" variant="outline" href="/databases/{database}/skill" download="SKILL.md" data-sveltekit-reload>
			<Download />스킬 문서 받기
		</Button>
	</div>
</section>

{/if}

{@render children?.()}

{#if show !== 'mcp'}
<section class="flex shrink-0 flex-col gap-3">
	<div class="flex items-center justify-between gap-2">
		<div class="flex items-baseline gap-2">
			<h2 class="text-base font-bold">API 키</h2>
			<span class="text-xs text-muted-foreground">{active.length}개</span>
		</div>
		<Dialog.Root bind:open={issuing}>
			<Dialog.Trigger class={buttonVariants({ size: 'sm' })}><Plus />키 발급</Dialog.Trigger>
			<Dialog.Content>
				<Dialog.Header>
					<Dialog.Title>{database}의 키 발급</Dialog.Title>
					<Dialog.Description>발급한 키는 목록에서 dibiBox 비밀번호를 확인하고 다시 볼 수 있습니다.</Dialog.Description>
				</Dialog.Header>
				<form method="POST" action="?/issue" {@attach enhance(withLoading(issue))} class="grid gap-4">
					<div class="grid gap-2">
						<Label for="key-label">이름</Label>
						<Input id="key-label" name="label" autocomplete="off" placeholder="예: 블로그 서버" maxlength={60} required />
					</div>
					<div class="grid gap-2">
						<Label for="key-permission">권한</Label>
						<NativeSelect.Root id="key-permission" name="permission" autocomplete="off" class="w-full">
							<NativeSelect.Option value="ro">읽기</NativeSelect.Option>
							<NativeSelect.Option value="rw">읽기 및 쓰기</NativeSelect.Option>
						</NativeSelect.Root>
					</div>
					{#if form && 'message' in form}<p class="text-destructive" role="alert">{form.message}</p>{/if}
					<Dialog.Footer>
						<Button type="submit">발급</Button>
					</Dialog.Footer>
				</form>
			</Dialog.Content>
		</Dialog.Root>
	</div>
	{#if vault}<p class="text-xs text-muted-foreground">회원가입을 받는 서비스를 만들 때 사용합니다.</p>{/if}

	{#if form && 'key' in form && form.key}
		<Card.Root class="shrink-0 border-brand-orange">
			<Card.Header>
				<Card.Title>새 키</Card.Title>
				<Card.Description>앱의 설정에 옮겨 두세요. 나중에는 아래 목록에서 dibiBox 비밀번호를 확인하고 다시 볼 수 있습니다.</Card.Description>
			</Card.Header>
			<Card.Content class="flex flex-wrap items-center gap-2">
				<code class="rounded bg-muted px-2 py-1 text-sm break-all">{form.key}</code>
				<Button size="sm" variant="outline" onclick={() => copy(String(form.key))}>{copied ? '복사됨' : '복사'}</Button>
			</Card.Content>
		</Card.Root>
	{/if}

	{#if active.length}
		<ul class="grid grid-cols-1 gap-2">
			{#each active as key (key.id)}
				<li class={row}>
					<span class={tile}><KeyRound class="size-5" /></span>
					<span class="flex min-w-40 flex-1 flex-col gap-0.5">
						<span class="flex items-center gap-2">
							<span class="truncate font-bold" title={key.label}>{key.label}</span>
							<Badge variant={key.permission === 'rw' ? 'default' : 'secondary'}>
								{key.permission === 'rw' ? '읽기 및 쓰기' : '읽기'}
							</Badge>
						</span>
						<span class="text-xs text-muted-foreground">
							<code>{key.key_prefix}••••</code>
							· <span title={formatTime(key.created_at)}>{formatAgo(key.created_at)} 발급</span>
							· <span title={formatTime(key.last_used_at)}>마지막 사용 {formatAgo(key.last_used_at)}</span>
						</span>
					</span>
					<span class="ml-auto flex gap-2">
						{#each [['reissue', '재발급'], ['revoke', '폐기']] as [action, label] (action)}
							<form
								method="POST"
								action="?/{action}"
								{@attach enhance(withLoading(async ({ cancel }) => {
									const ok = await askConfirm({ title: `'${key.label}' 키를 ${label}할까요?`, description: '지금 키는 바로 못 쓰게 됩니다.', action: label, destructive: true });
									if (!ok) cancel();
									reset();
								}))}
							>
								<input type="hidden" name="id" value={key.id} />
								<Button type="submit" size="sm" variant="outline">{label}</Button>
							</form>
						{/each}
					</span>
					<div class="w-full">
						{#if key.revealable}
							<SecretField url="/databases/{database}/keys" id={key.id} what="API 키" />
						{:else}
							<p class="text-xs text-muted-foreground">예전에 발급한 키는 다시 볼 수 없습니다. 재발급하면 볼 수 있습니다.</p>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p class={blank}>쓰고 있는 키가 없습니다. '키 발급'으로 만드세요.</p>
	{/if}

	{#if revoked.length}
		<details class="text-muted-foreground">
			<summary class="cursor-pointer text-xs">폐기한 키 {revoked.length}개</summary>
			<ul class="mt-2 divide-y rounded-2xl border border-dashed px-4 text-xs">
				{#each revoked as key (key.id)}
					<li class="flex flex-wrap items-center justify-between gap-2 py-2">
						<span class="min-w-0 truncate">{key.label} · <code>{key.key_prefix}••••</code></span>
						<span title={formatTime(key.revoked_at)}>{formatAgo(key.revoked_at)} 폐기</span>
					</li>
				{/each}
			</ul>
		</details>
	{/if}
</section>
{/if}

{#if !vault}
<section class="flex shrink-0 flex-col gap-3">
	<div class="flex items-baseline gap-2">
		<h2 class="text-base font-bold">연결한 앱</h2>
		<span class="text-xs text-muted-foreground">{grants.length}개</span>
	</div>
	{#if grants.length}
		<ul class="grid grid-cols-1 gap-2">
			{#each grants as grant (grant.id)}
				<li class={row}>
					<span class={tile}><Plug class="size-5" /></span>
					<span class="flex min-w-40 flex-1 flex-col gap-0.5">
						<span class="flex items-center gap-2">
							<span class="truncate font-bold" title={grant.client_name}>{grant.client_name}</span>
							<Badge variant={grant.permission === 'rw' ? 'default' : 'secondary'}>
								{grant.permission === 'rw' ? '읽기 및 쓰기' : '읽기'}
							</Badge>
						</span>
						<span class="text-xs text-muted-foreground">
							<span title={formatTime(grant.created_at)}>{formatAgo(grant.created_at)} 허용</span>
							· <span title={formatTime(grant.last_used_at)}>마지막 사용 {formatAgo(grant.last_used_at)}</span>
						</span>
					</span>
					<form
						method="POST"
						action="?/disconnect"
						class="ml-auto"
						{@attach enhance(withLoading(async ({ cancel }) => {
							const ok = await askConfirm({ title: `'${grant.client_name}' 연결을 끊을까요?`, description: '다시 쓰려면 로그인해야 합니다.', action: '연결 끊기', destructive: true });
							if (!ok) cancel();
						}))}
					>
						<input type="hidden" name="id" value={grant.id} />
						<Button type="submit" size="sm" variant="outline">연결 끊기</Button>
					</form>
				</li>
			{/each}
		</ul>
	{:else}
		<p class={blank}>OAuth로 연결한 앱이 없습니다.</p>
	{/if}
</section>
{/if}
