<script lang="ts">
	import { CircleCheck, CircleX, ExternalLink, FileUp, Stethoscope } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { copyText } from '#lib/clipboard.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { formatSize, formatTime } from '#lib/format.js';

	let { bucket, stored, publicBase, maxUpload, form }: {
		bucket: { name: string; storage: 'local' | 'garage'; public: boolean };
		stored: { files: { key: string; size: number; modified: number }[]; more: boolean; problem: string };
		publicBase: string;
		maxUpload: number;
		form: Record<string, any> | null;
	} = $props();

	let busy = $state(false);
	let tooBig = $state('');
	let copied = $state('');
	/** 파일 이름 → 로그인 정보 없이 요청한 결과 */
	let access = $state<Record<string, string>>({});

	const limit = $derived(formatSize(maxUpload));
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
			<span class="text-xs font-normal text-muted-foreground">{stored.files.length}{stored.more ? '+' : ''}개</span>
		{/if}
	</h2>

	{#if stored.problem}
		<p class="rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-destructive" role="alert">{stored.problem}</p>
	{:else}
		<form
			method="POST"
			action="?/upload"
			enctype="multipart/form-data"
			{@attach enhance(({ formData, cancel }) => {
				const file = formData.get('file');
				const folder = String(formData.get('folder') ?? '');
				tooBig = file instanceof File && file.size > maxUpload ? `파일 하나는 ${limit}까지 올릴 수 있습니다.` : '';
				if (tooBig) return cancel();
				const key = [folder, file instanceof File ? file.name : ''].join('/').normalize('NFC').split('/').filter(Boolean).join('/');
				if (stored.files.some((f: { key: string }) => f.key === key) && !confirm(`'${key}' 파일이 있습니다. 덮어쓸까요?`)) return cancel();
				busy = true;
				return async ({ update }) => {
					await update();
					busy = false;
				};
			})}
			class="flex flex-wrap items-center gap-2 rounded-2xl border bg-card p-4 shadow-xs"
		>
			<Input name="file" type="file" class="max-w-sm grow basis-48" aria-label="올릴 파일" required />
			<Input name="folder" class="w-44" placeholder="폴더 (선택)" aria-label="폴더" autocomplete="off" />
			<Button type="submit" disabled={busy}>{busy ? '올리는 중' : '올리기'}</Button>
			<span class="text-xs text-muted-foreground">파일 하나에 {limit}까지</span>
			{#if tooBig}<p class="w-full text-destructive" role="alert">{tooBig}</p>{/if}
		</form>

		{#if stored.files.length}
			<ul class="grid grid-cols-1 gap-2">
				{#each stored.files as file (file.key)}
					<li class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
						<span class="flex min-w-48 flex-1 flex-col gap-0.5">
							<span class="font-bold break-all">{file.key}</span>
							<span class="text-xs text-muted-foreground">{formatSize(file.size)} · {formatTime(file.modified)}</span>
							{#if access[file.key]}<span class="text-xs" role="status">{access[file.key]}</span>{/if}
						</span>
						<span class="ml-auto flex flex-wrap gap-2">
							<Button
								size="sm"
								variant="outline"
								href="/storage/{bucket.name}/file?key={encodeURIComponent(file.key)}"
								target="_blank"
								data-sveltekit-reload
							>
								<ExternalLink />열기
							</Button>
							{#if bucket.public}
								<Button size="sm" variant="outline" onclick={() => probe(file.key)}>외부 접속 확인</Button>
								<Button size="sm" variant="outline" onclick={() => copy(file.key)}>
									{copied === file.key ? '복사했습니다' : '공개 주소 복사'}
								</Button>
							{/if}
							<form
								method="POST"
								action="?/remove"
								{@attach enhance(({ cancel }) => {
									if (!confirm(`'${file.key}' 파일을 삭제할까요?`)) cancel();
								})}
							>
								<input type="hidden" name="key" value={file.key} />
								<Button type="submit" size="sm" variant="outline">삭제</Button>
							</form>
						</span>
					</li>
				{/each}
			</ul>
			{#if stored.more}<p class="text-xs text-muted-foreground">이름 순서로 100개까지 보입니다.</p>{/if}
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
		<h2 class="mt-3 flex items-center gap-2 text-base font-bold"><Stethoscope class="size-4" />연결 점검</h2>
		<div class="flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
			<form
				method="POST"
				action="?/check"
				{@attach enhance(() => {
					busy = true;
					return async ({ update }) => {
						await update();
						busy = false;
					};
				})}
				class="flex flex-wrap items-center gap-3"
			>
				<Button type="submit" disabled={busy}><Stethoscope />{busy ? '점검 중' : '점검하기'}</Button>
				<span class="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
					잠깐 쓰는 키를 만들어 작은 파일을 올리고 받고 지운 뒤 키를 삭제합니다. dibiBox 서버에서 S3 주소로 접속합니다.
				</span>
			</form>
			{#if form?.steps}
				<ul class="flex flex-col gap-1">
					{#each form.steps as step (step.name)}
						<li class="flex flex-wrap items-center gap-2">
							{#if step.ok}<CircleCheck class="size-4 text-brand-orange" />{:else}<CircleX class="size-4 text-destructive" />{/if}
							<span>{step.name} {step.ok ? '성공' : '실패'}</span>
							{#if step.detail}<span class="text-xs break-all text-destructive">{step.detail}</span>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</section>
