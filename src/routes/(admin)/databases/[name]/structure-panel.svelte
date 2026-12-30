<script lang="ts">
	import { Pencil, Plus, Trash2 } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { emptyColumn, type Change } from '#lib/table-sql.js';

	let {
		table,
		edit
	}: {
		table: { name: string; type: string; sql: string; columns: { name: string; type: string; notNull: number; defaultValue: string | null; pk: number }[] };
		/** 바꿀 내용을 고르면 확인 창을 연다. */
		edit: (change: Change) => void;
	} = $props();
	const view = $derived(table.type === 'view');
</script>

<div class="flex flex-wrap gap-2">
	{#if !view}
		<Button size="sm" onclick={() => edit({ kind: 'addColumn', table: table.name, column: emptyColumn() })}><Plus />열 추가</Button>
		<Button size="sm" variant="outline" onclick={() => edit({ kind: 'renameTable', table: table.name, to: table.name })}>
			<Pencil />이름 변경
		</Button>
	{/if}
	<Button size="sm" variant="destructive" class="ml-auto" onclick={() => edit({ kind: 'dropTable', table: table.name, view })}>
		<Trash2 />{view ? '뷰 삭제' : '테이블 삭제'}
	</Button>
</div>

<div class="overflow-hidden rounded-xl border">
	<Table.Root>
		<Table.Header>
			<Table.Row class="bg-muted/50">
				<Table.Head class="pl-4">열</Table.Head>
				<Table.Head>타입</Table.Head>
				<Table.Head>제약</Table.Head>
				{#if !view}<Table.Head class="pr-4 text-right">동작</Table.Head>{/if}
			</Table.Row>
		</Table.Header>
		<Table.Body>
			{#each table.columns as column (column.name)}
				<Table.Row>
					<Table.Cell class="pl-4 font-bold">{column.name}</Table.Cell>
					<Table.Cell class="text-muted-foreground">{column.type}</Table.Cell>
					<Table.Cell class="text-muted-foreground">
						{[column.pk ? '기본 키' : '', column.notNull ? '필수' : '', column.defaultValue === null ? '' : `기본값 ${column.defaultValue}`].filter(Boolean).join(', ')}
					</Table.Cell>
					{#if !view}
						<Table.Cell class="pr-4">
							<div class="flex justify-end gap-2">
								<Button size="sm" variant="outline" onclick={() => edit({ kind: 'renameColumn', table: table.name, column: column.name, to: column.name })}>
									이름 변경
								</Button>
								<Button size="sm" variant="outline" onclick={() => edit({ kind: 'dropColumn', table: table.name, column: column.name })}>삭제</Button>
							</div>
						</Table.Cell>
					{/if}
				</Table.Row>
			{/each}
		</Table.Body>
	</Table.Root>
</div>

<details>
	<summary class="text-muted-foreground">만든 문장(SQL) 보기</summary>
	<pre class="mt-2 overflow-auto rounded-lg bg-muted p-3 text-xs">{table.sql}</pre>
</details>
