<script lang="ts">
	import { Lock, Plus, Table2, Trash2, X } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import EmptyState from '#lib/components/common/empty-state.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { withLoading } from '#lib/pending.svelte.js';
	import { notify } from '#lib/toast.svelte.js';

	let { tables, apiAllowed }: { tables: { name: string; columns: { name: string; definition: string }[] }[]; apiAllowed: boolean } = $props();
	const uid = $props.id();

	const TYPES = [
		['TEXT', '글 (TEXT)'],
		['INTEGER', '정수 (INTEGER)'],
		['REAL', '실수 (REAL)'],
		['BLOB', '바이너리 (BLOB)']
	];
	const empty = () => ({ name: '', type: 'TEXT', notNull: false });
	/** 새 테이블이면 table이 비어 있고, 열 추가면 대상 테이블 이름이다. */
	// 창을 닫는 동안에도 입력칸이 값을 쓸 수 있어, 내용은 비우지 않고 열림 여부만 따로 둔다.
	let editing = $state<{ table: string | null; name: string; columns: ReturnType<typeof empty>[] }>({ table: null, name: '', columns: [empty()] });
	let opened = $state(false);
	let message = $state('');

	const change = $derived.by(() => {
		return JSON.stringify(
			editing.table === null
				? { op: 'addTable', table: editing.name.trim(), columns: editing.columns }
				: { op: 'addColumn', table: editing.table, column: editing.columns[0] }
		);
	});
	const ready = $derived(editing.columns.every((c) => c.name.trim()) && (editing.table !== null || !!editing.name.trim()));

	function open(table: string | null) {
		message = '';
		editing = { table, name: '', columns: [empty()] };
		opened = true;
	}
</script>

<section class="flex flex-col gap-3">
	<p class="flex items-start gap-2 rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
		<Lock class="mt-0.5 size-4 shrink-0" />
		<span>
			저장하는 값은 사용자마다 잠기며 이 화면에서도 볼 수 없습니다. 모든 테이블에는 <code>id</code>(UUID)와
			<code>user_id</code>가 자동으로 들어갑니다. 이름은 영문으로 시작하고 영문, 숫자, 밑줄(_)을 씁니다.
		</span>
	</p>

	<div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-4 shadow-xs">
		<div class="flex min-w-0 flex-col gap-0.5">
			<strong>API로 구조 추가 {apiAllowed ? '허용 중' : '꺼짐'}</strong>
			<span class="text-xs text-muted-foreground">켜면 읽기 및 쓰기 API 키로 테이블과 열을 더할 수 있습니다. 삭제와 이름 변경은 이 화면에서만 합니다.</span>
		</div>
		<form method="POST" action="?/structureApi" {@attach enhance(withLoading())}>
			<input type="hidden" name="allowed" value={apiAllowed ? '0' : '1'} />
			<Button type="submit" size="sm" variant="outline">{apiAllowed ? '끄기' : '허용'}</Button>
		</form>
	</div>

	{#each tables as table (table.name)}
		<article class="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="flex min-w-0 items-center gap-2 text-base font-bold"><Table2 class="size-4 shrink-0" /><span class="truncate">{table.name}</span></h2>
				<div class="flex gap-2">
					<Button size="sm" variant="outline" onclick={() => open(table.name)}><Plus />열 추가</Button>
					<form
						method="POST"
						action="?/vaultTable"
						{@attach enhance(withLoading(async ({ cancel }) => {
							const ok = await askConfirm({ title: `'${table.name}' 테이블을 삭제할까요?`, description: '모든 사용자의 데이터가 지워지며 되돌릴 수 없습니다.', action: '삭제', destructive: true });
							if (!ok) cancel();
							return async ({ update }) => update();
						}))}
					>
						<input type="hidden" name="change" value={JSON.stringify({ op: 'dropTable', table: table.name })} />
						<Button type="submit" size="sm" variant="outline"><Trash2 />삭제</Button>
					</form>
				</div>
			</div>
			<ul class="flex flex-wrap gap-2">
				{#each table.columns as column (column.name)}
					<li class="rounded-lg bg-muted px-2 py-1 text-xs">
						<strong>{column.name}</strong> <span class="text-muted-foreground">{column.definition}</span>
					</li>
				{/each}
			</ul>
		</article>
	{:else}
		<div class="rounded-2xl border bg-card p-5 shadow-xs">
			<EmptyState icon={Table2} message="테이블이 없습니다." />
		</div>
	{/each}

	<Button size="lg" class="h-10 w-full" onclick={() => open(null)}><Plus />새 테이블</Button>
</section>

<Dialog.Root bind:open={opened}>
	<Dialog.Content class="max-h-[90svh] overflow-y-auto sm:max-w-xl">
			<Dialog.Header>
				<Dialog.Title>{editing.table === null ? '새 테이블' : `${editing.table}에 열 추가`}</Dialog.Title>
				<Dialog.Description>
					{editing.table === null ? '열 타입은 나중에 바꿀 수 없습니다.' : '나중에 더한 열의 기존 행은 비어 있습니다.'}
				</Dialog.Description>
			</Dialog.Header>
			<form
				method="POST"
				action="?/vaultTable"
				{@attach enhance(withLoading(() => async ({ result, update }) => {
					if (result.type === 'failure') {
						message = String(result.data?.tableMessage ?? '실행하지 못했습니다.');
						return;
					}
					opened = false;
					await update();
					notify('반영했습니다.');
				}))}
				class="grid min-w-0 gap-4"
			>
				<input type="hidden" name="change" value={change} />
				{#if editing.table === null}
					<div class="grid gap-2">
						<Label for="{uid}-table">테이블 이름</Label>
						<Input id="{uid}-table" bind:value={editing.name} placeholder="예: entries" autocomplete="off" autocapitalize="none" />
					</div>
				{/if}
				<div class="grid gap-2">
					{#each editing.columns as column, index (column)}
						<div class="flex flex-wrap items-center gap-2 rounded-xl border p-3">
							<Input id="{uid}-column-{index}" bind:value={column.name} aria-label="열 이름" placeholder="열 이름" autocomplete="off" autocapitalize="none" class="min-w-32 flex-1" />
							<NativeSelect.Root id="{uid}-type-{index}" bind:value={column.type} aria-label="열 타입">
								{#each TYPES as [value, label] (value)}
									<NativeSelect.Option {value}>{label}</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
							{#if editing.table === null}
								<label class="flex items-center gap-1.5"><input id="{uid}-required-{index}" type="checkbox" bind:checked={column.notNull} />필수</label>
							{/if}
							{#if editing.columns.length > 1}
								<Button type="button" size="icon" variant="ghost" aria-label="열 빼기" onclick={() => editing.columns.splice(index, 1)}><X /></Button>
							{/if}
						</div>
					{/each}
					{#if editing.table === null}
						<Button type="button" variant="outline" onclick={() => editing.columns.push(empty())}><Plus />열 더 넣기</Button>
					{/if}
				</div>
				{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
				<Dialog.Footer>
					<Button type="submit" disabled={!ready}>실행</Button>
				</Dialog.Footer>
			</form>
	</Dialog.Content>
</Dialog.Root>
