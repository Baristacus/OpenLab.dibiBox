<script lang="ts">
	import { Plus, X } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import { withLoading } from '#lib/pending.svelte.js';
	import { changeSql, COLUMN_TYPES, emptyColumn, type Change, type ColumnSpec } from '#lib/table-sql.js';
	import { notify } from '#lib/toast.svelte.js';

	let { change = $bindable(null) }: { change?: Change | null } = $props();
	const uid = $props.id();
	let message = $state('');
	/** 삭제할 때 따라 적는 이름 */
	let typed = $state('');

	const TITLES = {
		create: '새 테이블',
		renameTable: '테이블 이름 변경',
		dropTable: '테이블 삭제',
		addColumn: '열 추가',
		renameColumn: '열 이름 변경',
		dropColumn: '열 삭제'
	};
	const preview = $derived.by(() => {
		if (!change) return { sql: '', problem: '' };
		try {
			return { sql: changeSql(change), problem: '' };
		} catch (error) {
			return { sql: '', problem: (error as Error).message };
		}
	});
	const dropping = $derived(change?.kind === 'dropTable' ? change.table : change?.kind === 'dropColumn' ? change.column : null);

	function close() {
		change = null;
		message = '';
		typed = '';
	}
</script>

{#snippet fields(column: ColumnSpec, row: number, keys: boolean, remove?: () => void)}
	{const id = $derived(`${uid}-column-${row}`)}
	<div class="flex flex-col gap-2 rounded-xl border p-3">
		<div class="flex gap-2">
			<Input id="{id}-name" bind:value={column.name} aria-label="열 이름" placeholder="열 이름" autocomplete="off" autocapitalize="none" class="min-w-0 flex-1" />
			<NativeSelect.Root id="{id}-type" bind:value={column.type} aria-label="열 타입">
				{#each COLUMN_TYPES as [value, label] (value)}
					<NativeSelect.Option {value}>{label}</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
			{#if remove}
				<Button type="button" size="icon" variant="ghost" aria-label="열 빼기" onclick={remove}><X /></Button>
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
			{#if keys}
				<label class="flex items-center gap-1.5"><input id="{id}-primaryKey" type="checkbox" bind:checked={column.primaryKey} />기본 키</label>
			{/if}
			<label class="flex items-center gap-1.5"><input id="{id}-notNull" type="checkbox" bind:checked={column.notNull} />필수</label>
			{#if keys}
				<label class="flex items-center gap-1.5"><input id="{id}-unique" type="checkbox" bind:checked={column.unique} />중복 금지</label>
			{/if}
			<Input id="{id}-default" bind:value={column.defaultValue} aria-label="기본값" placeholder="기본값 (선택)" autocomplete="off" class="min-w-32 flex-1" />
		</div>
	</div>
{/snippet}

<Dialog.Root open={!!change} onOpenChange={(open) => !open && close()}>
	<Dialog.Content class="max-h-[90svh] overflow-y-auto sm:max-w-xl">
		{#if change}
			<Dialog.Header>
				<Dialog.Title>{change.kind === 'dropTable' && change.view ? '뷰 삭제' : TITLES[change.kind]}</Dialog.Title>
				<Dialog.Description>
					{#if change.kind === 'create'}
						기본값은 글자, 숫자, NULL, CURRENT_TIMESTAMP를 적을 수 있습니다.
					{:else if change.kind === 'renameTable' || change.kind === 'renameColumn'}
						예전 이름을 쓰는 앱의 SQL은 오류가 납니다.
					{:else if change.kind === 'addColumn'}
						{change.table} 테이블에 열을 더합니다. 필수 열은 기본값이 있어야 합니다.
					{:else}
						되돌릴 수 없습니다. 필요하면 먼저 백업하세요.
					{/if}
				</Dialog.Description>
			</Dialog.Header>
			<form
				method="POST"
				action="?/table"
				{@attach enhance(withLoading(() => async ({ result, update }) => {
					if (result.type === 'failure') {
						message = String(result.data?.tableMessage ?? '실행하지 못했습니다.');
						return;
					}
					close();
					await update();
					if (result.type === 'redirect') notify('반영했습니다.');
				}))}
				class="grid min-w-0 gap-4"
			>
				<input type="hidden" name="change" value={JSON.stringify(change)} />

				{#if change.kind === 'create'}
					<div class="grid gap-2">
						<Label for="table-name">테이블 이름</Label>
						<Input id="table-name" bind:value={change.table} placeholder="예: posts" autocomplete="off" autocapitalize="none" />
					</div>
					<div class="grid gap-2">
						<span class="font-medium">열</span>
						{#each change.columns as column, index (column)}
							{@render fields(column, index, true, change.columns.length > 1 ? () => change?.kind === 'create' && change.columns.splice(index, 1) : undefined)}
						{/each}
						<Button type="button" variant="outline" onclick={() => change?.kind === 'create' && change.columns.push(emptyColumn())}>
							<Plus />열 더 넣기
						</Button>
					</div>
				{:else if change.kind === 'addColumn'}
					{@render fields(change.column, 0, false)}
				{:else if change.kind === 'renameTable' || change.kind === 'renameColumn'}
					<div class="grid gap-2">
						<Label for="rename-to">새 이름</Label>
						<Input id="rename-to" bind:value={change.to} autocomplete="off" autocapitalize="none" />
					</div>
				{:else}
					<div class="grid gap-2">
						<Label for="drop-confirm">확인을 위해 <code>{dropping}</code>을(를) 적으세요</Label>
						<Input id="drop-confirm" bind:value={typed} autocomplete="off" autocapitalize="none" />
					</div>
				{/if}

				<div class="grid min-w-0 gap-1">
					<span class="text-xs text-muted-foreground">실행할 SQL</span>
					<pre class="overflow-x-auto rounded-lg bg-muted p-3 text-xs">{preview.sql || preview.problem}</pre>
				</div>
				{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
				<Dialog.Footer>
					<Button
						type="submit"
						variant={dropping === null ? 'default' : 'destructive'}
						disabled={!preview.sql || (dropping !== null && typed !== dropping)}
					>
						{dropping === null ? '실행' : '삭제'}
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
