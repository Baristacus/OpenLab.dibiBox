<script lang="ts">
	import { KeyRound } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { copyText } from '#lib/clipboard.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { withLoading } from '#lib/pending.svelte.js';
	import { formatAgo } from '#lib/format.js';

	const uid = $props.id();
	interface UserKey {
		id: string;
		label: string;
		write: boolean;
		createdAt: number;
	}
	let login = $state('');
	let password = $state('');
	let message = $state('');
	let key = $state('');
	let keys = $state<UserKey[] | null>(null);
	let copied = $state(false);

	// 결과를 이 화면에만 둔다. 페이지 데이터를 다시 읽지 않아 새 키가 사라지지 않는다.
	const submit = withLoading(() => async ({ result }) => {
		message = '';
		if (result.type !== 'success') {
			message = result.type === 'failure' ? String(result.data?.message ?? '실패했습니다.') : '실패했습니다.';
			return;
		}
		const data = result.data as { userKey?: string; userKeys?: UserKey[] };
		if (data.userKey) {
			key = data.userKey;
			copied = false;
			keys = null;
		}
		if (data.userKeys) keys = data.userKeys;
	});
</script>

<section class="flex shrink-0 flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs">
	<div class="flex flex-col gap-1">
		<h2 class="text-base font-bold">사용자 키</h2>
		<p class="text-xs text-muted-foreground">
			암호 DB의 아이디와 비밀번호를 확인해 발급합니다. 이 키 하나로 그 사용자의 데이터를 읽고 씁니다. 만료는 없으며 폐기할 때까지 씁니다.
		</p>
	</div>
	<form method="POST" action="?/userKey" {@attach enhance(submit)} class="grid gap-3 sm:grid-cols-2">
		<div class="grid gap-2">
			<Label for="{uid}-login">아이디</Label>
			<Input id="{uid}-login" name="login" bind:value={login} autocomplete="off" autocapitalize="none" required />
		</div>
		<div class="grid gap-2">
			<Label for="{uid}-password">비밀번호</Label>
			<Input id="{uid}-password" name="password" type="password" bind:value={password} autocomplete="off" required />
		</div>
		<div class="grid gap-2">
			<Label for="{uid}-label">키 이름</Label>
			<Input id="{uid}-label" name="label" autocomplete="off" maxlength={100} placeholder="예: 내 노트북" />
		</div>
		<div class="grid gap-2">
			<Label for="{uid}-permission">권한</Label>
			<NativeSelect.Root id="{uid}-permission" name="permission" autocomplete="off" class="w-full">
				<NativeSelect.Option value="ro">읽기</NativeSelect.Option>
				<NativeSelect.Option value="rw">읽기 및 쓰기</NativeSelect.Option>
			</NativeSelect.Root>
		</div>
		<Button type="submit" name="intent" value="issue" size="lg" class="h-10 w-full">발급</Button>
		<Button type="submit" name="intent" value="list" size="lg" variant="outline" class="h-10 w-full">내 키 보기</Button>
	</form>
	{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}

	{#if key}
		<div class="flex flex-col gap-2 rounded-xl border border-brand-orange p-3">
			<p class="text-xs text-muted-foreground">지금 한 번만 보여 줍니다. 옮겨 두세요.</p>
			<div class="flex flex-wrap items-center gap-2">
				<code class="rounded bg-muted px-2 py-1 text-sm break-all">{key}</code>
				<Button size="sm" variant="outline" onclick={async () => (copied = await copyText(key, '사용자 키'))}>{copied ? '복사됨' : '복사'}</Button>
			</div>
		</div>
	{/if}

	{#if keys}
		<ul class="divide-y rounded-xl border px-3">
			{#each keys as item (item.id)}
				<li class="flex flex-wrap items-center justify-between gap-2 py-2">
					<span class="flex min-w-0 items-center gap-2">
						<KeyRound class="size-4 shrink-0" />
						<span class="truncate">{item.label || '이름 없음'}</span>
						<Badge variant={item.write ? 'default' : 'secondary'}>{item.write ? '읽기 및 쓰기' : '읽기'}</Badge>
						<span class="text-xs text-muted-foreground">{formatAgo(item.createdAt)} 발급</span>
					</span>
					<form method="POST" action="?/userKey" {@attach enhance(submit)}>
						<input type="hidden" name="intent" value="revoke" />
						<input type="hidden" name="id" value={item.id} />
						<input type="hidden" name="login" value={login} />
						<input type="hidden" name="password" value={password} />
						<Button type="submit" size="sm" variant="outline">폐기</Button>
					</form>
				</li>
			{:else}
				<li class="py-3 text-center text-muted-foreground">쓰고 있는 사용자 키가 없습니다.</li>
			{/each}
		</ul>
	{/if}
</section>
