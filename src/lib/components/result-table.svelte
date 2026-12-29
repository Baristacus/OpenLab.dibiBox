<script lang="ts">
	import * as Table from '#lib/components/ui/table/index.js';

	let { columns, rows }: { columns: string[]; rows: unknown[][] } = $props();

	const show = (value: unknown) =>
		value === null ? 'NULL' : typeof value === 'object' ? '(바이너리)' : String(value);
</script>

<div class="max-h-112 overflow-auto rounded-lg border">
	<Table.Root>
		<Table.Header class="bg-muted">
			<Table.Row>
				{#each columns as column, i (i)}<Table.Head>{column}</Table.Head>{/each}
			</Table.Row>
		</Table.Header>
		<Table.Body>
			{#each rows as row, i (i)}
				<Table.Row>
					{#each row as value, j (j)}
						<Table.Cell class={value === null ? 'text-muted-foreground' : 'max-w-xs truncate'}>
							{show(value)}
						</Table.Cell>
					{/each}
				</Table.Row>
			{:else}
				<Table.Row>
					<Table.Cell colspan={Math.max(columns.length, 1)} class="text-center text-muted-foreground">
						행이 없습니다.
					</Table.Cell>
				</Table.Row>
			{/each}
		</Table.Body>
	</Table.Root>
</div>
