<script lang="ts">
	import { KeyRound, Plus } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import EmptyState from '#lib/components/common/empty-state.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import * as Card from '#lib/components/ui/card/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { formatAgo, formatTime } from '#lib/format.js';
	import type { KeyRecord } from '#lib/server/keys/index.ts';

	let {
		database,
		keys,
		form
	}: {
		database: string;
		keys: KeyRecord[];
		/** 키 액션의 결과. 새 키 원문이나 오류 안내가 담긴다. */
		form: { key?: string; message?: string } | null;
	} = $props();
	let copied = $state(false);

	async function copy(key: string) {
		await navigator.clipboard.writeText(key);
		copied = true;
	}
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

<div class="flex items-center justify-between gap-2">
	<p class="text-muted-foreground">이 데이터베이스에서만 쓸 수 있는 키입니다.</p>
	<Dialog.Root bind:open={issuing}>
		<Dialog.Trigger class={buttonVariants({ size: 'sm' })}><Plus />키 발급</Dialog.Trigger>
		<Dialog.Content>
			<Dialog.Header>
				<Dialog.Title>{database}의 키 발급</Dialog.Title>
				<Dialog.Description>원문은 발급한 직후 한 번만 보입니다.</Dialog.Description>
			</Dialog.Header>
			<form method="POST" action="?/issue" {@attach enhance(issue)} class="grid gap-4">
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

{#if form && 'key' in form && form.key}
	<Card.Root class="shrink-0 border-brand-orange">
		<Card.Header>
			<Card.Title>새 키</Card.Title>
			<Card.Description>지금만 보입니다. 화면을 벗어나면 다시 볼 수 없으니 안전한 곳에 저장하세요.</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-wrap items-center gap-2">
			<code class="rounded bg-muted px-2 py-1 text-sm break-all">{form.key}</code>
			<Button size="sm" variant="outline" onclick={() => copy(String(form.key))}>{copied ? '복사됨' : '복사'}</Button>
		</Card.Content>
	</Card.Root>
{/if}
{#if keys.length}
	<ul class="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
		{#each keys as key (key.id)}
			<li class={['flex flex-col gap-4 rounded-2xl border p-5', key.revoked_at ? 'border-dashed text-muted-foreground' : 'bg-card shadow-xs']}>
				<div class="flex items-center gap-3">
					<span class={['flex size-11 shrink-0 items-center justify-center rounded-xl', key.revoked_at ? 'bg-muted' : 'bg-brand-navy text-white ring-1 ring-white/10']}>
						<KeyRound class="size-5" />
					</span>
					<span class="flex min-w-0 flex-col">
						<span class="truncate text-base font-bold" title={key.label}>{key.label}</span>
						<span class="text-xs text-muted-foreground" title={formatTime(key.created_at)}>{formatAgo(key.created_at)} 발급</span>
					</span>
					<Badge class="ml-auto" variant={key.revoked_at ? 'outline' : key.permission === 'rw' ? 'default' : 'secondary'}>
						{key.permission === 'rw' ? '읽기 및 쓰기' : '읽기'}
					</Badge>
				</div>
				<code class="truncate rounded-lg bg-muted px-3 py-2 text-xs">{key.key_prefix}••••••••</code>
				<p class="text-xs text-muted-foreground" title={formatTime(key.last_used_at)}>
					마지막 사용 {formatAgo(key.last_used_at)}
				</p>
				<div class="mt-auto flex min-h-10 items-end justify-end gap-2 border-t pt-3">
					{#if key.revoked_at}
						<span class="self-center text-xs" title={formatTime(key.revoked_at)}>{formatAgo(key.revoked_at)} 폐기됨</span>
					{:else}
						{#each [['reissue', '재발급'], ['revoke', '폐기']] as [action, label] (action)}
							<form
								method="POST"
								action="?/{action}"
								{@attach enhance(({ cancel }) => {
									if (!confirm(`'${key.label}' 키를 ${label}할까요? 지금 키는 바로 못 쓰게 됩니다.`)) cancel();
									reset();
								})}
							>
								<input type="hidden" name="id" value={key.id} />
								<Button type="submit" size="sm" variant="outline">{label}</Button>
							</form>
						{/each}
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{:else}
	<EmptyState icon={KeyRound} message="발급한 키가 없습니다. 위의 '키 발급'으로 만드세요." />
{/if}
