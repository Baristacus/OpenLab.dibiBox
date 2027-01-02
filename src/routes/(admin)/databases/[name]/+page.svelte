<script lang="ts">
	import { BookOpenText, Check, Copy, Database, Download, ExternalLink, Eye, KeyRound, Lock, Play, Plus, Search, SquareTerminal, Table2, Trash2, Undo2, Upload, UserX, Wrench } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { page } from '$app/state';
	import { copyText } from '#lib/clipboard.js';
	import EmptyState from '#lib/components/common/empty-state.svelte';
	import FileUpload, { type UploadItem } from '#lib/components/common/file-upload.svelte';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import RefreshButton from '#lib/components/common/refresh-button.svelte';
	import ResultTable from '#lib/components/result-table.svelte';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { emptyColumn, type Change } from '#lib/table-sql.js';
	import { formatAgo, formatSize, formatTime } from '#lib/format.js';

	import KeysPanel from './keys-panel.svelte';
	import MasterPassword from './master-password.svelte';
	import StructurePanel from './structure-panel.svelte';
	import TableDialog from './table-dialog.svelte';
	import UserKeys from './user-keys.svelte';
	import VaultTables from './vault-tables.svelte';

	let { data, form } = $props();
	// 다른 데이터베이스로 옮기면 화면은 재사용되므로, 데이터베이스 이름이 바뀔 때 입력 상태를 처음으로 되돌린다.
	const name = $derived(data.database.name);
	const path = $derived(`${data.account?.name}/${data.database.name}`);
	let tab = $derived.by(() => {
		void name;
		return 'data';
	});
	let sql = $derived.by(() => {
		void name;
		return 'SELECT name FROM sqlite_schema;';
	});
	let confirmName = $derived.by(() => {
		void name;
		return '';
	});
	/** 지우려는 암호 DB 사용자의 아이디 */
	let userLogin = $derived.by(() => {
		void name;
		return '';
	});
	/** 사용자 삭제를 확인하는 창 */
	let askingUser = $state(false);
	/** 복원하려고 고른 파일 */
	let restoreItems = $derived.by(() => {
		void name;
		return [] as UploadItem[];
	});

	/** 테이블 화면에서 데이터와 구조 가운데 무엇을 볼지 */
	let part = $derived.by(() => {
		void name;
		return 'rows';
	});
	let change = $state<Change | null>(null);
	const newTable = () =>
		(change = {
			kind: 'create',
			table: '',
			columns: [{ ...emptyColumn(), name: 'id', type: 'INTEGER', primaryKey: true }]
		});

	const endpoints = $derived(
		[
			['HTTP', `${page.url.origin}/api/${path}/query`],
			['MCP', `${page.url.origin}/api/${path}/mcp`]
		] as const
	);
	let copied = $state('');
	async function copy(url: string, what: string) {
		if (!(await copyText(url, what))) return;
		copied = url;
		setTimeout(() => (copied = ''), 1500);
	}

	const stats = $derived([
		['크기', formatSize(data.database.size_bytes), undefined],
		['테이블', `${data.vault ? data.vault.length : data.tables.filter((t) => t.type === 'table').length}개`, undefined],
		['마지막 사용', formatAgo(data.database.last_used_at), formatTime(data.database.last_used_at)],
		['만든 날', formatAgo(data.database.created_at), formatTime(data.database.created_at)],
		...(data.vault ? [['사용자', `${data.userCount.toLocaleString('ko-KR')}명`, undefined] as const] : [])
	] as const);
	const current = $derived(data.tables.find((t) => t.name === data.selected));
	const tile = 'flex size-11 shrink-0 items-center justify-center rounded-xl';
	const card = 'rounded-2xl border bg-card p-5 shadow-xs';
</script>

<PageHeader title="데이터베이스" crumb={data.database.name}>
	{#snippet actions()}
		{#if !data.vault}
			<Button size="sm" variant="outline" href="/databases/{data.database.name}/docs" target="_blank" data-sveltekit-reload>
				<BookOpenText />API 문서<ExternalLink aria-hidden="true" /><span class="sr-only">(새 탭에서 열림)</span>
			</Button>
		{/if}
	{/snippet}
</PageHeader>

<PageBody>
	<section class={['shrink-0', card]}>
		<div class="flex flex-wrap items-center gap-x-8 gap-y-4">
			<div class="flex min-w-0 items-center gap-3">
				<span class={[tile, 'bg-brand-navy text-white ring-1 ring-white/10']}>
					{#if data.vault}<Lock class="size-5" />{:else}<Database class="size-5" />{/if}
				</span>
				<span class="flex min-w-0 flex-col">
					<span class="truncate text-lg font-bold">{data.database.name}</span>
					<span class="truncate text-xs text-muted-foreground">{data.account?.name}{data.vault ? ' · 암호 DB' : ''}</span>
				</span>
			</div>
			<dl class={['grid grow grid-cols-2 gap-4', data.vault ? 'sm:grid-cols-5' : 'sm:grid-cols-4']}>
				{#each stats as [label, value, title] (label)}
					<div class="border-l pl-3">
						<dt class="text-xs text-muted-foreground">{label}</dt>
						<dd class="font-semibold tabular-nums" {title}>{value}</dd>
					</div>
				{/each}
			</dl>
		</div>
		<ul class="mt-4 grid grid-cols-1 gap-2 border-t pt-4">
			{#each endpoints as [kind, url] (kind)}
				<li class="flex items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-2">
					<span class="w-10 shrink-0 text-xs font-bold text-muted-foreground">{kind}</span>
					<code class="min-w-0 grow truncate text-xs" title={url}>{url}</code>
					<Button size="icon-sm" variant="ghost" aria-label="{kind} 주소 복사" onclick={() => copy(url, `${kind} 주소`)}>
						{#if copied === url}<Check class="text-brand-orange" />{:else}<Copy />{/if}
					</Button>
				</li>
			{/each}
		</ul>
	</section>

	<!-- 액션 결과는 어느 탭에서 보냈든 보이도록 탭 밖에 둔다. -->
	{#if form && 'message' in form}<p class="text-destructive" role="alert">{form.message}</p>{/if}
	{#if form && 'restored' in form}<p role="status">백업에서 복원했습니다.</p>{/if}
	{#if form && 'reverted' in form}<p role="status">마이그레이션 직전 상태로 되돌렸습니다.</p>{/if}
	{#if form && 'userDeleted' in form}<p role="status">{form.userDeleted} 사용자와 데이터를 삭제했습니다.</p>{/if}

	{#key name}
	<Tabs.Root bind:value={tab} class="gap-4">
		<div class="flex items-center justify-between gap-2">
			<Tabs.List>
				<Tabs.Trigger value="data" class="px-2 sm:px-3"><Table2 class="hidden sm:block" />테이블</Tabs.Trigger>
				{#if !data.vault}
					<Tabs.Trigger value="sql" class="px-2 sm:px-3"><SquareTerminal class="hidden sm:block" />SQL 실행</Tabs.Trigger>
				{/if}
				<Tabs.Trigger value="keys" class="px-2 sm:px-3"><KeyRound class="hidden sm:block" />API 키</Tabs.Trigger>
				<Tabs.Trigger value="manage" class="px-2 sm:px-3"><Wrench class="hidden sm:block" />백업과 삭제</Tabs.Trigger>
			</Tabs.List>
			{#if tab === 'data'}<RefreshButton />{/if}
		</div>

		<Tabs.Content value="data">
			{#if data.vault}
				<VaultTables tables={data.vault} />
			{:else if data.selected && data.view}
				<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
					<nav aria-label="테이블" class="flex gap-1 overflow-x-auto rounded-2xl border bg-card p-2 shadow-xs lg:flex-col">
						{#each data.tables as table (table.name)}
							{const active = $derived(table.name === data.selected)}
							<a
								href="?table={encodeURIComponent(table.name)}"
								aria-current={active ? 'true' : undefined}
								class={['flex shrink-0 items-center gap-2 rounded-lg px-3 py-2', active ? 'bg-accent font-semibold text-accent-foreground' : 'hover:bg-muted']}
							>
								{#if table.type === 'view'}
									<Eye class={['size-4 shrink-0', active && 'text-brand-orange']} />
									<span class="sr-only">뷰</span>
								{:else}
									<Table2 class={['size-4 shrink-0', active && 'text-brand-orange']} />
								{/if}
								<span class="truncate">{table.name}</span>
							</a>
						{/each}
						<Button size="sm" variant="outline" class="shrink-0 lg:mt-1" onclick={newTable}><Plus />새 테이블</Button>
						<Button size="sm" variant="ghost" class="shrink-0" href="/databases/{data.database.name}/schema" download><Download />구조 SQL</Button>
					</nav>

					<section class={['flex min-w-0 flex-col gap-3', card]}>
						<div class="flex items-center justify-between gap-2">
							<h2 class="truncate text-base font-bold">{data.selected}</h2>
							{#if !data.view.message && part === 'rows'}
								<div class="ml-auto flex shrink-0 items-center gap-2">
									<Button
										size="sm"
										variant="outline"
										disabled={data.page === 1}
										href={data.page === 1 ? undefined : `?table=${encodeURIComponent(data.selected)}&page=${data.page - 1}`}
									>
										이전
									</Button>
									<span class="tabular-nums">{data.page}쪽</span>
									<Button
										size="sm"
										variant="outline"
										disabled={!data.view.more}
										href={data.view.more ? `?table=${encodeURIComponent(data.selected)}&page=${data.page + 1}` : undefined}
									>
										다음
									</Button>
								</div>
							{/if}
						</div>
						<Tabs.Root bind:value={part} class="gap-3">
							<Tabs.List>
								<Tabs.Trigger value="rows">데이터</Tabs.Trigger>
								<Tabs.Trigger value="columns">구조</Tabs.Trigger>
							</Tabs.List>
							<Tabs.Content value="rows" class="flex min-w-0 flex-col gap-3">
								{#if data.view.message}
									<p class="text-destructive">{data.view.message}</p>
								{:else}
									<ResultTable columns={data.view.columns} rows={data.view.rows} />
								{/if}
							</Tabs.Content>
							<Tabs.Content value="columns" class="flex min-w-0 flex-col gap-3">
								{#if current}<StructurePanel table={current} edit={(next) => (change = next)} />{/if}
							</Tabs.Content>
						</Tabs.Root>
					</section>
				</div>
			{:else}
				<div class={card}>
					<EmptyState icon={Table2} message="테이블이 없습니다." />
					<Button size="lg" class="mt-3 h-10 w-full" onclick={newTable}><Plus />새 테이블</Button>
				</div>
			{/if}
		</Tabs.Content>

		{#if !data.vault}
		<Tabs.Content value="sql" class="flex flex-col gap-4">
			<form
				method="POST"
				action="?/sql"
				{@attach enhance(withLoading(() => ({ update }) => update({ reset: false })))}
				class="overflow-hidden rounded-2xl border bg-card shadow-xs focus-within:border-brand-orange"
			>
				<Textarea
					name="sql"
					autocomplete="off"
					bind:value={sql}
					rows={5}
					class="field-sizing-content min-h-[calc(5lh+(--spacing(8)))] resize-none rounded-none border-0 p-4 font-mono focus-visible:ring-0 dark:bg-transparent"
					aria-label="SQL"
					spellcheck={false}
				/>
				<div class="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/60 px-4 py-2">
					<span class="text-xs text-muted-foreground">한 번에 한 문장만 실행합니다. 쓰기 문장은 바로 반영됩니다.</span>
					<Button type="submit" size="sm"><Play />실행</Button>
				</div>
			</form>
			{#if form && 'result' in form && form.result}
				<section class={['flex min-w-0 flex-col gap-3', card]}>
					{#if form.result.changes === null}
						<p class="text-muted-foreground">{form.result.rows.length}행 · {form.result.ms}ms</p>
						<ResultTable columns={form.result.columns} rows={form.result.rows} />
					{:else}
						<p role="status">실행했습니다. 바뀐 행: {form.result.changes}</p>
					{/if}
				</section>
			{/if}
		</Tabs.Content>
		{/if}

		<Tabs.Content value="keys" class="flex flex-col gap-6">
			<KeysPanel database={name} account={data.account?.name ?? ''} keys={data.keys} grants={data.grants} vault={!!data.vault} {form}>
				{#if data.vault}{#key name}<UserKeys database={name} />{/key}{/if}
			</KeysPanel>
		</Tabs.Content>

		<Tabs.Content value="manage" class={['grid grid-cols-1 gap-4 md:grid-cols-2', data.vault && 'xl:grid-cols-6']}>
			<!-- 암호 DB는 넓은 화면에서 계정 카드 두 개를 첫 줄에, 백업, 복원, 삭제를 둘째 줄에 놓는다. -->
			{#if data.vault}
				{#key name}<MasterPassword />{/key}
				{const found = $derived(form && 'foundUser' in form && form.foundUser?.login === userLogin.trim() ? form.foundUser : null)}
				<section class={['flex flex-col gap-4 xl:col-span-3', card]}>
					<div class="flex items-center gap-3">
						<span class={[tile, 'bg-brand-navy text-white ring-1 ring-white/10']}><UserX class="size-5" /></span>
						<h2 class="text-base font-bold">사용자 삭제</h2>
					</div>
					<p class="text-muted-foreground">
						탈퇴 요청이나 비밀번호와 복구 키를 모두 잃은 사용자를 지웁니다. 아이디는 잠겨 저장돼 목록이 없으므로 정확히 입력해 찾으세요. 데이터베이스를 만들 때의 마스터 계정은 지울 수 없고 사용자 수에서도 빠집니다. 마스터 계정도 다른 사용자의 데이터는 볼 수 없습니다.
					</p>
					<form method="POST" action="?/findUser" {@attach enhance(withLoading(() => ({ update }) => update({ reset: false })))} class="mt-auto flex gap-2">
						<Input name="login" bind:value={userLogin} autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="찾을 아이디" aria-label="찾을 아이디" class="h-10" />
						<Button type="submit" size="lg" variant="outline" class="h-10 shrink-0" disabled={!userLogin.trim()}><Search />찾기</Button>
					</form>
					{#if form && 'userMessage' in form}<p class="text-destructive" role="alert">{form.userMessage}</p>{/if}
									{#if found}
						<dl class="grid grid-cols-1 gap-3 rounded-xl bg-muted p-4 sm:grid-cols-3 xl:grid-cols-1">
							<div><dt class="text-xs text-muted-foreground">아이디</dt><dd class="font-semibold break-all">{found.login}</dd></div>
							<div><dt class="text-xs text-muted-foreground">가입한 때</dt><dd class="font-semibold">{formatTime(found.createdAt)}</dd></div>
							<div><dt class="text-xs text-muted-foreground">데이터</dt><dd class="font-semibold tabular-nums">{found.rows.toLocaleString('ko-KR')}행</dd></div>
						</dl>
						{#if found.master}
							<p class="text-muted-foreground" role="status">마스터 계정은 지울 수 없습니다. 데이터베이스를 삭제하면 함께 지워집니다.</p>
						{:else}
						<AlertDialog.Root bind:open={askingUser}>
							<AlertDialog.Trigger class={buttonVariants({ variant: 'destructive', size: 'lg', class: 'h-10 w-full' })}>
								<UserX />이 사용자 삭제
							</AlertDialog.Trigger>
							<AlertDialog.Content>
								<form
									method="POST"
									action="?/deleteUser"
									{@attach enhance(withLoading(() => async ({ result, update }) => {
										askingUser = false;
										await update();
										if (result.type === 'success') userLogin = '';
									}))}
									class="grid gap-4"
								>
									<AlertDialog.Header>
										<AlertDialog.Title>{found.login} 사용자를 삭제할까요?</AlertDialog.Title>
										<AlertDialog.Description>
											이 사용자의 데이터와 키가 모두 지워지며 되돌릴 수 없습니다. 전에 받은 백업에는 남아 있습니다.
										</AlertDialog.Description>
									</AlertDialog.Header>
									<input type="hidden" name="login" value={found.login} />
									<AlertDialog.Footer>
										<AlertDialog.Cancel type="button">취소</AlertDialog.Cancel>
										<Button type="submit" variant="destructive">삭제</Button>
									</AlertDialog.Footer>
								</form>
							</AlertDialog.Content>
						</AlertDialog.Root>
						{/if}
					{/if}
				</section>
			{/if}
			<section class={['flex flex-col gap-4', data.vault && 'xl:col-span-2', card]}>
				<div class="flex items-center gap-3">
					<span class={[tile, 'bg-brand-navy text-white ring-1 ring-white/10']}><Download class="size-5" /></span>
					<h2 class="text-base font-bold">백업</h2>
				</div>
				<p class="text-muted-foreground">
					<strong>이 데이터베이스만</strong> SQLite 파일로 받습니다. 계정, 모든 데이터베이스, 저장소 파일까지 한 번에 백업하려면 
					<a href="/settings?tab=backup" class="underline underline-offset-4">설정의 백업</a>을 쓰세요.
				</p>
				<Button class={data.vault ? 'mt-auto h-10 w-full' : 'mt-auto self-start'} href="/databases/{data.database.name}/backup" download data-sveltekit-reload>
					<Download />백업 받기
				</Button>
			</section>
			<section class={['flex flex-col gap-4', data.vault && 'xl:col-span-2', card]}>
				<div class="flex items-center gap-3">
					<span class={[tile, 'bg-brand-navy text-white ring-1 ring-white/10']}><Upload class="size-5" /></span>
					<h2 class="text-base font-bold">복원</h2>
				</div>
				<p class="text-muted-foreground">올린 파일의 내용으로 바꿉니다. 바꾸기 직전 내용은 데이터 폴더에 .before-restore 파일로 한 벌 남습니다.</p>
				<form
					method="POST"
					action="?/restore"
					enctype="multipart/form-data"
					{@attach enhance(withLoading(({ formData, cancel }) => {
						if (!restoreItems.length) return cancel();
						formData.set('file', restoreItems[0].file);
						return async ({ result, update }) => {
							await update();
							if (result.type === 'success') restoreItems = [];
						};
					}))}
					class="mt-auto flex flex-col gap-3"
				>
					<FileUpload bind:items={restoreItems} maxSize={data.maxUpload} multiple={false} hint="SQLite 백업 파일 하나, {formatSize(data.maxUpload)}까지" />
					<Button type="submit" size="lg" class="h-10 w-full" disabled={!restoreItems.length}><Upload />복원</Button>
				</form>
			</section>
			{#if data.migratedAt}
				<section class={['flex flex-col gap-4 md:col-span-2', card]}>
					<div class="flex items-center gap-3">
						<span class={[tile, 'bg-brand-navy text-white ring-1 ring-white/10']}><Undo2 class="size-5" /></span>
						<h2 class="text-base font-bold">마이그레이션 되돌리기</h2>
					</div>
					<p class="text-muted-foreground">
						<strong title={formatTime(data.migratedAt)}>{formatAgo(data.migratedAt)}</strong> 적용한 마이그레이션의 직전 상태가 남아 있습니다. 가장 최근 것 하나만 보관합니다.
					</p>
					<AlertDialog.Root>
						<AlertDialog.Trigger class={buttonVariants({ variant: 'outline', size: 'lg', class: 'h-10 w-full' })}>
							<Undo2 />직전 상태로 되돌리기
						</AlertDialog.Trigger>
						<AlertDialog.Content>
							<form method="POST" action="?/revert" {@attach enhance(withLoading())} class="grid gap-4">
								<AlertDialog.Header>
									<AlertDialog.Title>마이그레이션 직전 상태로 되돌릴까요?</AlertDialog.Title>
									<AlertDialog.Description>
										그 뒤에 쓴 데이터는 사라집니다. 지금 내용은 데이터 폴더에 .before-restore 파일로 한 벌 남습니다.
									</AlertDialog.Description>
								</AlertDialog.Header>
								<AlertDialog.Footer>
									<AlertDialog.Cancel type="button">취소</AlertDialog.Cancel>
									<AlertDialog.Action type="submit">되돌리기</AlertDialog.Action>
								</AlertDialog.Footer>
							</form>
						</AlertDialog.Content>
					</AlertDialog.Root>
				</section>
			{/if}
			<section class={['flex flex-col gap-4 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 md:col-span-2', data.vault && 'xl:col-span-2']}>
				<div class="flex items-center gap-3">
					<span class={[tile, 'bg-destructive/10 text-destructive']}><Trash2 class="size-5" /></span>
					<h2 class="text-base font-bold">삭제</h2>
				</div>
				<p class="text-muted-foreground">데이터베이스 파일과 이 데이터베이스의 키가 모두 지워지며 되돌릴 수 없습니다.</p>
				<AlertDialog.Root onOpenChange={() => (confirmName = '')}>
					<AlertDialog.Trigger class={buttonVariants({ variant: 'destructive', class: data.vault ? 'mt-auto h-10 w-full' : 'mt-auto self-start' })}>
						<Trash2 />데이터베이스 삭제
					</AlertDialog.Trigger>
					<AlertDialog.Content>
						<form method="POST" action="?/delete" {@attach enhance(withLoading())} class="grid gap-4">
							<AlertDialog.Header>
								<AlertDialog.Title>{path}를 삭제할까요?</AlertDialog.Title>
								<AlertDialog.Description>
									확인하려면 데이터베이스 이름 <strong>{data.database.name}</strong>을 입력하세요.
								</AlertDialog.Description>
							</AlertDialog.Header>
							<Input name="confirm" bind:value={confirmName} autocomplete="off" aria-label="데이터베이스 이름 확인" />
							<AlertDialog.Footer>
								<AlertDialog.Cancel type="button">취소</AlertDialog.Cancel>
								<Button type="submit" variant="destructive" disabled={confirmName !== data.database.name}>삭제</Button>
							</AlertDialog.Footer>
						</form>
					</AlertDialog.Content>
				</AlertDialog.Root>
			</section>
		</Tabs.Content>
	</Tabs.Root>
	{/key}
</PageBody>

<TableDialog bind:change />
