<script lang="ts">
	import { Archive, Download, Plus, Upload } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import FileUpload, { type UploadItem } from '#lib/components/common/file-upload.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { formatSize, formatTime } from '#lib/format.js';
	import { withLoading } from '#lib/pending.svelte.js';

	import type { ActionData, PageData } from './$types.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	/** 복구하려고 고른 백업 이름 */
	let restoring = $state('');
	/** 내려받으려고 고른 백업 이름 */
	let downloading = $state('');
	let downloadMessage = $state('');
	function closeDownload() {
		downloading = '';
		downloadMessage = '';
	}
	let items = $state<UploadItem[]>([]);
</script>

<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">서버 전체 백업</h2>
		<p class="text-muted-foreground">
			계정, 데이터베이스, dibiBox 저장소의 파일, 암호화 키를 압축 파일 하나에 담아 데이터 폴더의 <code>backups</code>에 둡니다.
			Garage의 파일은 담지 않습니다. 같은 디스크의 백업은 디스크 고장을 막지 못하니 <strong>내려받아 따로 보관하세요.</strong>
			백업 파일에는 모든 데이터가 암호화 없이 들어 있습니다.
		</p>

	{#if form && 'backupMessage' in form && !restoring}<p class="shrink-0 text-destructive" role="alert">{form.backupMessage}</p>{/if}
	{#if form && 'created' in form}<p class="shrink-0" role="status">{form.created} 백업을 만들었습니다.</p>{/if}
	{#if form && 'uploaded' in form}<p class="shrink-0" role="status">{form.uploaded} 이름으로 올렸습니다.</p>{/if}

	{#if data.backups.length}
		<div class="shrink-0 overflow-hidden rounded-xl border">
			<Table.Root>
				<Table.Header>
					<Table.Row class="bg-muted/50">
						<Table.Head class="pl-4">이름</Table.Head>
						<Table.Head class="text-right">크기</Table.Head>
						<Table.Head>만든 때</Table.Head>
						<Table.Head class="pr-4 text-right">동작</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each data.backups as backup (backup.name)}
						<Table.Row>
							<Table.Cell class="pl-4 font-bold">{backup.name}</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{formatSize(backup.size)}</Table.Cell>
							<Table.Cell class="text-muted-foreground">{formatTime(backup.created)}</Table.Cell>
							<Table.Cell class="pr-4">
								<div class="flex justify-end gap-2">
									<Button size="sm" variant="outline" onclick={() => (downloading = backup.name)}><Download />내려받기</Button>
									<Button size="sm" variant="outline" onclick={() => (restoring = backup.name)}>복구</Button>
									<form
										method="POST"
										action="?tab=backup&/removeBackup"
										{@attach enhance(withLoading(async ({ cancel }) => {
											const ok = await askConfirm({ title: '백업 파일을 삭제할까요?', description: backup.name, action: '삭제', destructive: true });
											if (!ok) cancel();
										}))}
									>
										<input type="hidden" name="name" value={backup.name} />
										<Button type="submit" size="sm" variant="outline">삭제</Button>
									</form>
								</div>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		</div>
	{:else}
		<div class="flex shrink-0 flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-muted-foreground">
			<Archive class="size-6" />
			<p>아직 백업이 없습니다.</p>
		</div>
	{/if}
		<form method="POST" action="?tab=backup&/create" {@attach enhance(withLoading())}>
			<Button type="submit" size="lg" class="h-10 w-full"><Plus />백업 만들기</Button>
		</form>
	</section>

	<section class="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card p-5 shadow-xs">
		<h2 class="text-base font-bold">백업 파일 올리기</h2>
		<p class="text-muted-foreground">
			내려받아 둔 백업을 목록에 넣습니다. 올린 뒤 "복구"를 누르세요. {formatSize(data.maxUpload)}보다 큰 파일은 서버의 <code>backups</code> 폴더에 직접 복사하세요.
		</p>
		<form
			method="POST"
			action="?tab=backup&/upload"
			enctype="multipart/form-data"
			{@attach enhance(withLoading(({ formData, cancel }) => {
				if (!items.length) return cancel();
				formData.set('file', items[0].file);
				return async ({ result, update }) => {
					await update();
					if (result.type === 'success') items = [];
				};
			}))}
			class="flex flex-col gap-3"
		>
			<FileUpload bind:items maxSize={data.maxUpload} multiple={false} accept=".gz" hint="백업 파일(.tar.gz) 하나, {formatSize(data.maxUpload)}까지" />
			<Button type="submit" size="lg" class="h-10 w-full" disabled={!items.length}><Upload />올리기</Button>
		</form>
	</section>

<Dialog.Root open={!!restoring} onOpenChange={(open) => !open && (restoring = '')}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>백업에서 복구</Dialog.Title>
			<Dialog.Description>{restoring}의 내용으로 서버 전체를 바꿉니다.</Dialog.Description>
		</Dialog.Header>
		<ul class="list-disc pl-4 text-muted-foreground">
			<li>백업 뒤에 만들거나 바꾼 데이터베이스와 파일은 사라집니다.</li>
			<li><strong class="text-destructive">백업 뒤에 폐기한 API 키가 다시 살아나고</strong>, 비밀번호와 OIDC 연결도 백업할 때의 것이 됩니다.</li>
			<li>모두 로그아웃됩니다. OAuth로 연결한 앱은 다시 허용해야 합니다.</li>
			<li>복구하는 동안에는 모든 요청을 받지 않습니다.</li>
			<li>지금 상태는 <code>before-restore</code> 백업으로 먼저 남깁니다.</li>
		</ul>
		<form method="POST" action="?tab=backup&/restore" {@attach enhance(withLoading())} class="grid gap-4">
			<input type="hidden" name="name" value={restoring} />
			<div class="grid gap-2">
				<Label for="restore-password">지금 비밀번호</Label>
				<Input id="restore-password" name="password" type="password" autocomplete="current-password" required />
			</div>
			{#if form && 'backupMessage' in form}<p class="text-destructive" role="alert">{form.backupMessage}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" variant="destructive">복구</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root open={!!downloading} onOpenChange={(open) => !open && closeDownload()}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>백업 내려받기</Dialog.Title>
			<Dialog.Description>{downloading}에는 모든 데이터와 암호화 키가 들어 있습니다.</Dialog.Description>
		</Dialog.Header>
		<form
			method="POST"
			action="?tab=backup&/download"
			{@attach enhance(withLoading(() => async ({ result }) => {
				// 화면의 다른 안내를 지우지 않게, 결과는 여기서만 받는다.
				if (result.type === 'success' && result.data?.download) {
					closeDownload();
					window.location.assign(String(result.data.download));
				} else if (result.type === 'failure') downloadMessage = String(result.data?.downloadMessage ?? '내려받지 못했습니다.');
				else if (result.type === 'redirect') window.location.assign(result.location);
				else downloadMessage = '내려받지 못했습니다.';
			}))}
			class="grid gap-4"
		>
			<input type="hidden" name="name" value={downloading} />
			<div class="grid gap-2">
				<Label for="download-password">지금 비밀번호</Label>
				<Input id="download-password" name="password" type="password" autocomplete="current-password" required />
			</div>
			{#if downloadMessage}<p class="text-destructive" role="alert">{downloadMessage}</p>{/if}
			<Dialog.Footer>
				<Button type="submit"><Download />내려받기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
