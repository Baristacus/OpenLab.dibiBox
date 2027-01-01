<script lang="ts">
	import { ChevronRight, Database, KeyRound, Lock, Plus, Table2 } from '@lucide/svelte';
	import NewDatabaseDialog from '#lib/components/new-database-dialog.svelte';
	import EmptyState from '#lib/components/common/empty-state.svelte';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { formatAgo, formatSize, formatTime } from '#lib/format.js';

	let { data } = $props();
	let creating = $state(false);
</script>

<PageHeader title="데이터베이스" description={data.databases.length ? `SQLite 데이터베이스 ${data.databases.length}개` : '프로젝트마다 따로 두는 SQLite 데이터베이스'}>
	{#snippet actions()}
		<Button size="sm" onclick={() => (creating = true)}><Plus />새 데이터베이스</Button>
	{/snippet}
</PageHeader>

<PageBody>
	{#if data.databases.length}
		<ul class="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
			{#each data.databases as database (database.id)}
				<li>
					<a
						href="/databases/{database.name}"
						class="group flex h-full flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs transition-colors hover:border-brand-orange/60 focus-visible:border-brand-orange"
					>
						<div class="flex items-center gap-3">
							<span class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10">
								{#if database.kind === 'vault'}<Lock class="size-5" />{:else}<Database class="size-5" />{/if}
							</span>
							<span class="flex min-w-0 flex-col">
								<span class="truncate text-base font-bold" title={database.name}>{database.name}</span>
								<span class="truncate text-xs text-muted-foreground">{data.account?.name}</span>
							</span>
							<ChevronRight class="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-orange" />
						</div>
						<div class="flex gap-4 text-muted-foreground">
							<span class="flex items-center gap-1.5">
								{#if database.kind === 'vault'}
									<Lock class="size-4" />암호 DB
								{:else}
									<Table2 class="size-4" />테이블 {database.tables ?? '—'}{database.tables === null ? '' : '개'}
								{/if}
							</span>
							<span class="flex items-center gap-1.5"><KeyRound class="size-4" />키 {database.keys}개</span>
						</div>
						<div class="flex items-end justify-between gap-2 border-t pt-3">
							<span class="text-lg font-semibold tabular-nums">{formatSize(database.size_bytes)}</span>
							<span class="text-xs text-muted-foreground" title={formatTime(database.last_used_at)}>
								마지막 사용 {formatAgo(database.last_used_at)}
							</span>
						</div>
					</a>
				</li>
			{/each}
		</ul>
	{:else}
		<EmptyState icon={Database} message="아직 데이터베이스가 없습니다. 오른쪽 위의 '새 데이터베이스'로 만드세요." />
	{/if}
</PageBody>

<NewDatabaseDialog bind:open={creating} />
