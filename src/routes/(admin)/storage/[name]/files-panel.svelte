<script lang="ts">
	import { Download, ExternalLink, FileUp } from '@lucide/svelte';
	import { deserialize, enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { refreshAll } from '$app/navigation';
	import FileUpload, { type UploadItem } from '#lib/components/common/file-upload.svelte';
	import { copyText } from '#lib/clipboard.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as Table from '#lib/components/ui/table/index.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import { formatSize, formatTime } from '#lib/format.js';

	let { bucket, stored, publicBase, maxUpload, form }: {
		bucket: { name: string; storage: 'local' | 'garage'; public: boolean; objects: number };
		stored: { files: { key: string; size: number; modified: number }[]; more: boolean; page: number; problem: string };
		publicBase: string;
		maxUpload: number;
		form: Record<string, any> | null;
	} = $props();

	let busy = $state(false);
	let items = $state<UploadItem[]>([]);
	let folder = $state('');
	let problem = $state('');
	let done = $state('');
	let copied = $state('');
	/** 파일 이름 → 로그인 정보 없이 요청한 결과 */
	let access = $state<Record<string, string>>({});

	/** 서버가 저장하는 이름과 같은 규칙: 앞뒤와 겹친 /를 없애고 풀어 쓴 한글을 합친다. */
	const keyOf = (name: string) => `${folder}/${name}`.normalize('NFC').split('/').filter(Boolean).join('/');
	const badFolder = $derived(folder.split('/').some((part) => part === '.' || part === '..'));
	const example = $derived(keyOf(items[0]?.file.name ?? '파일이름.png'));

	async function takenNames(keys: string[]) {
		const response = await fetch(`/storage/${bucket.name}/file`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ keys })
		}).catch(() => null);
		// 확인하지 못했으면 덮어쓰지 않도록 올리지 않는다.
		if (!response?.ok) throw new Error('같은 이름의 파일이 있는지 확인하지 못해 올리지 않았습니다.');
		return ((await response.json()) as { taken: string[] }).taken;
	}

	/** 파일 하나를 올린다. 올리지 못하면 이유를 돌려준다. */
	async function send(file: File, into: string) {
		const body = new FormData();
		body.set('file', file);
		body.set('folder', into);
		try {
			const response = await fetch('?/upload', { method: 'POST', body, headers: { accept: 'application/json', 'x-sveltekit-action': 'true' } });
			const result = deserialize(await response.text());
			if (result.type === 'success') return '';
			return result.type === 'failure' ? String(result.data?.message) : '올리지 못했습니다.';
		} catch {
			return '올리지 못했습니다. 로그인과 네트워크를 확인하세요.';
		}
	}

	async function upload() {
		busy = true;
		problem = done = '';
		const into = folder;
		try {
			const taken = await takenNames(items.map((item) => keyOf(item.file.name)));
			if (
				taken.length &&
				!(await askConfirm({
					title: taken.length === 1 ? `'${taken[0]}' 파일을 덮어쓸까요?` : `같은 이름의 파일 ${taken.length}개를 덮어쓸까요?`,
					description: taken.length === 1 ? '같은 이름의 파일이 있습니다.' : taken.join(', '),
					action: '덮어쓰기',
					destructive: true
				}))
			)
				return;
			let count = 0;
			// 하나씩 보내, 실패한 파일만 목록에 남긴다.
			for (const item of [...items]) {
				item.state = 'uploading';
				item.message = await send(item.file, into);
				if (item.message) item.state = 'failed';
				else {
					count++;
					items = items.filter((other) => other !== item);
				}
			}
			if (count) done = `${count}개를 올렸습니다.`;
			if (count) await refreshAll();
		} catch (error) {
			problem = (error as Error).message;
		} finally {
			busy = false;
		}
	}
	const fileUrl = (key: string) => `/storage/${bucket.name}/file?key=${encodeURIComponent(key)}`;
	const addressOf = (key: string) => publicBase + key.split('/').map(encodeURIComponent).join('/');

	async function probe(key: string) {
		access[key] = '확인 중';
		try {
			const response = await fetch(addressOf(key), { method: 'HEAD', credentials: 'omit', cache: 'no-store' });
			access[key] = response.ok ? `로그인 없이 열립니다 (${response.status})` : `열리지 않습니다 (${response.status})`;
		} catch {
			access[key] = '접속하지 못했습니다';
		}
	}

	async function copy(key: string) {
		if (!(await copyText(addressOf(key), '공개 주소'))) return;
		copied = key;
		setTimeout(() => (copied = ''), 1500);
	}
</script>

<section class="flex shrink-0 flex-col gap-3">
	<h2 class="flex items-center gap-2 text-base font-bold">
		<FileUp class="size-4" />파일
		{#if !stored.problem}
			<span class="text-xs font-normal text-muted-foreground">{bucket.objects}개</span>
		{/if}
	</h2>

	{#if stored.problem}
		<p class="rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-destructive" role="alert">{stored.problem} <span class="block text-xs">'설정과 삭제' 탭의 연결 점검으로 어디서 막히는지 확인할 수 있습니다.</span></p>
	{:else}
		<div class="flex flex-col gap-4 rounded-2xl border bg-card p-4 shadow-xs">
			<FileUpload bind:items maxSize={maxUpload} {busy} folderNotice="폴더는 놓을 수 없습니다. 파일을 골라 놓고, 폴더는 아래에 이름으로 적어 주세요." />

			{#if bucket.public}
				<p class="text-xs text-muted-foreground">
					공개 버킷입니다. 여기서 올리는 사진(JPEG, PNG, HEIC)과 동영상(MP4, MOV)은 촬영 위치를 지우고 저장합니다. 다른 형식과 S3 앱으로 올리는 파일은 지우지 않습니다.
				</p>
			{/if}

			<div class="grid gap-2">
				<Label for="upload-folder">저장할 폴더 <span class="font-normal text-muted-foreground">(선택)</span></Label>
				<Input id="upload-folder" bind:value={folder} disabled={busy} placeholder="예: posts/2026" autocomplete="off" autocapitalize="none" class="max-w-md" />
				<ul class="list-disc pl-4 text-xs text-muted-foreground">
					<li>비워 두면 버킷의 맨 위에 저장합니다.</li>
					<li><code>/</code>로 여러 단계를 만듭니다. 폴더를 미리 만들 필요는 없습니다.</li>
					<li>폴더는 파일 이름의 앞부분이 됩니다. 공개 주소와 앱에서도 이 이름을 그대로 씁니다.</li>
				</ul>
				{#if badFolder}
					<p class="text-destructive" role="alert">폴더 이름으로 <code>.</code>이나 <code>..</code>는 쓸 수 없습니다.</p>
				{:else}
					<p class="text-xs">
						저장되는 이름 <code class="rounded bg-muted px-1.5 py-0.5 break-all">{example}</code>
						{#if items.length > 1}<span class="text-muted-foreground">외 {items.length - 1}개</span>{/if}
					</p>
				{/if}
			</div>

			<div class="flex flex-col gap-2">
				<Button size="lg" class="h-10 w-full" disabled={busy || !items.length || badFolder} onclick={upload}>
					<FileUp />{busy ? '올리는 중' : items.length ? `${items.length}개 올리기` : '올리기'}
				</Button>
				{#if done}<span role="status">{done}</span>{/if}
				{#if problem}<span class="text-destructive" role="alert">{problem}</span>{/if}
			</div>
		</div>

		{#if stored.files.length}
			<div class="overflow-hidden rounded-2xl border bg-card shadow-xs">
				<Table.Root>
					<Table.Header class="bg-muted/60">
						<Table.Row>
							<Table.Head class="pl-4">이름</Table.Head>
							<Table.Head class="text-right">크기</Table.Head>
							<Table.Head>수정한 때</Table.Head>
							<Table.Head class="pr-4 text-right">동작</Table.Head>
						</Table.Row>
					</Table.Header>
					<Table.Body>
						{#each stored.files as file (file.key)}
							<Table.Row>
								<Table.Cell class="w-full min-w-48 pl-4 whitespace-normal">
									<span class="font-bold break-all">{file.key}</span>
									{#if access[file.key]}<span class="block text-xs" role="status">{access[file.key]}</span>{/if}
								</Table.Cell>
								<Table.Cell class="text-right tabular-nums">{formatSize(file.size)}</Table.Cell>
								<Table.Cell class="text-muted-foreground">{formatTime(file.modified)}</Table.Cell>
								<Table.Cell class="pr-4">
									<span class="flex justify-end gap-2">
										<Button size="sm" variant="outline" href={fileUrl(file.key)} target="_blank" data-sveltekit-reload>
											<ExternalLink />열기
										</Button>
										<Button size="sm" variant="outline" href="{fileUrl(file.key)}&download" download data-sveltekit-reload>
											<Download />다운로드
										</Button>
										{#if bucket.public}
											<Button size="sm" variant="outline" onclick={() => probe(file.key)}>외부 접속 확인</Button>
											<Button size="sm" variant="outline" onclick={() => copy(file.key)}>
												{copied === file.key ? '복사했습니다' : '공개 주소 복사'}
											</Button>
										{/if}
										<form
											method="POST"
											action="?/remove&page={stored.page}"
											{@attach enhance(withLoading(async ({ cancel }) => {
												const ok = await askConfirm({ title: `'${file.key}' 파일을 삭제할까요?`, description: '되돌릴 수 없습니다.', action: '삭제', destructive: true });
												if (!ok) cancel();
											}))}
										>
											<input type="hidden" name="key" value={file.key} />
											<Button type="submit" size="sm" variant="outline">삭제</Button>
										</form>
									</span>
								</Table.Cell>
							</Table.Row>
						{/each}
					</Table.Body>
				</Table.Root>
			</div>
			{#if stored.page > 1 || stored.more}
				<nav class="flex items-center justify-end gap-2" aria-label="파일 목록 쪽">
					<Button size="sm" variant="outline" disabled={stored.page === 1} href={stored.page === 1 ? undefined : `?page=${stored.page - 1}`} data-sveltekit-reset={false}>
						이전
					</Button>
					<span class="tabular-nums">{stored.page}쪽</span>
					<Button size="sm" variant="outline" disabled={!stored.more} href={stored.more ? `?page=${stored.page + 1}` : undefined} data-sveltekit-reset={false}>
						다음
					</Button>
				</nav>
			{/if}
			{#if bucket.storage === 'local' && !bucket.public}
				<p class="text-xs text-muted-foreground">비공개 버킷입니다. 외부 접속을 확인하려면 '설정과 삭제' 탭에서 공개 읽기를 켜세요.</p>
			{/if}
		{:else}
			<p class="rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground">파일이 없습니다.</p>
		{/if}
	{/if}

	{#if bucket.storage === 'garage'}
		<p class="text-xs text-muted-foreground">
			파일을 다루려고 Garage에 <code>dibibox-files</code> 키를 만들어 씁니다. 저장소 연결을 끊으면 삭제합니다.
		</p>
	{/if}
</section>
