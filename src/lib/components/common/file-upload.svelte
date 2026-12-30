<script lang="ts" module>
	export interface UploadItem {
		file: File;
		/** 고를 때의 이름. 번호를 붙였으면 file.name과 다르다. */
		original: string;
		state: 'waiting' | 'uploading' | 'failed';
		/** 올리지 못한 이유 */
		message: string;
	}
</script>

<script lang="ts">
	import { File as FileIcon, FileImage, FileUp, LoaderCircle, X } from '@lucide/svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { formatSize } from '#lib/format.js';

	/* 끌어다 놓거나 눌러서 파일을 고르고, 올리기 전 목록을 보여 준다. 올리는 일은 부모가 한다. */
	let {
		items = $bindable(),
		maxSize,
		busy = false,
		multiple = true,
		accept,
		hint,
		folderNotice = '폴더는 놓을 수 없습니다. 파일을 골라 놓아 주세요.'
	}: {
		items: UploadItem[];
		maxSize: number;
		busy?: boolean;
		/** false면 하나만 받고, 다시 고르면 바꾼다. */
		multiple?: boolean;
		accept?: string;
		/** 고르는 영역의 안내 문구 */
		hint?: string;
		folderNotice?: string;
	} = $props();
	const uid = $props.id();

	let dragging = $state(false);
	let notice = $state('');
	let renamed = $state<string[]>([]);

	const total = $derived(items.reduce((sum, item) => sum + item.file.size, 0));

	function add(files: File[]) {
		const big = files.filter((file) => file.size > maxSize);
		notice = big.length ? `${big.map((file) => `${file.name} (${formatSize(file.size)})`).join(', ')}은 ${formatSize(maxSize)}를 넘어 올릴 수 없습니다.` : '';
		renamed = [];
		if (!multiple) {
			if (files.length > 1) notice = '파일 하나만 올릴 수 있습니다. 하나만 골라 주세요.';
			else if (files.length && !big.length) items = [{ file: files[0], original: files[0].name, state: 'waiting', message: '' }];
			return;
		}
		const next = [...items];
		for (const file of files.filter((file) => file.size <= maxSize)) {
			// 이름, 크기, 수정한 때가 모두 같으면 같은 파일을 다시 담은 것으로 본다.
			if (next.some((i) => i.original === file.name && i.file.size === file.size && i.file.lastModified === file.lastModified)) continue;
			const name = freeName(file.name, next);
			if (name !== file.name) renamed.push(`${file.name} → ${name}`);
			const kept = name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
			next.push({ file: kept, original: file.name, state: 'waiting', message: '' });
		}
		items = next;
	}

	/** 목록에 같은 이름의 다른 파일이 있으면 '이름 (2).확장자'처럼 번호를 붙인다. */
	function freeName(name: string, list: UploadItem[]) {
		// 서버는 풀어 쓴 한글을 합쳐 저장하므로 합친 모양으로 견준다.
		const taken = new Set(list.map((item) => item.file.name.normalize('NFC')));
		const dot = name.lastIndexOf('.');
		const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
		let next = name;
		for (let n = 2; taken.has(next.normalize('NFC')); n++) next = `${stem} (${n})${extension}`;
		return next;
	}

	function drop(event: DragEvent) {
		event.preventDefault();
		dragging = false;
		if (busy) return;
		const entries = Array.from(event.dataTransfer?.items ?? [], (item) => item.webkitGetAsEntry());
		if (entries.some((entry) => entry?.isDirectory)) {
			notice = folderNotice;
			return;
		}
		add(Array.from(event.dataTransfer?.files ?? []));
	}
</script>

<!-- 영역을 벗어난 곳에 놓아도 브라우저가 파일을 열어 화면을 떠나지 않게 한다. -->
<svelte:window ondragover={(e) => e.preventDefault()} ondrop={(e) => e.preventDefault()} />

<div class="flex flex-col gap-3">
	<label
		class={[
			'flex flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors focus-within:border-brand-orange',
			busy ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:border-brand-orange hover:bg-brand-orange/5',
			dragging && 'border-brand-orange bg-brand-orange/10'
		]}
		ondragover={(e) => {
			e.preventDefault();
			dragging = !busy;
		}}
		ondragleave={(e) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dragging = false;
		}}
		ondrop={drop}
	>
		<FileUp class="mb-1 size-6 text-muted-foreground" />
		<span class="font-bold">파일을 여기에 끌어다 놓거나 눌러서 고르세요</span>
		<span class="text-xs text-muted-foreground">{hint ?? `여러 개를 고를 수 있습니다. 파일 하나에 ${formatSize(maxSize)}까지`}</span>
		<input
			id="{uid}-file"
			type="file"
			{multiple}
			{accept}
			class="sr-only"
			disabled={busy}
			onchange={(e) => {
				add(Array.from(e.currentTarget.files ?? []));
				// 뺀 파일을 다시 고를 수 있게 비운다.
				e.currentTarget.value = '';
			}}
		/>
	</label>

	{#if notice}<p class="text-destructive" role="alert">{notice}</p>{/if}
	{#if renamed.length && items.length}
		<p class="text-xs break-all" role="status">이름이 같은 파일이 있어 번호를 붙였습니다. {renamed.join(', ')}</p>
	{/if}

	{#if items.length}
		{#if multiple}<p class="text-xs text-muted-foreground">올릴 파일 {items.length}개 · {formatSize(total)}</p>{/if}
		<ul class={['grid grid-cols-1 gap-2', multiple && 'sm:grid-cols-2']}>
			{#each items as item (item.file.name)}
				<li class={['flex items-center gap-3 rounded-xl border p-3', item.state === 'failed' && 'border-destructive/40 bg-destructive/5']}>
					<span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
						{#if item.state === 'uploading'}
							<LoaderCircle class="size-4 animate-spin" />
						{:else if item.file.type.startsWith('image/')}
							<FileImage class="size-4" />
						{:else}
							<FileIcon class="size-4" />
						{/if}
					</span>
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="truncate font-bold" title={item.file.name}>{item.file.name}</span>
						<span class="text-xs text-muted-foreground">{formatSize(item.file.size)}{item.state === 'uploading' ? ' · 올리는 중' : ''}</span>
						{#if item.message}<span class="text-xs text-destructive" role="alert">{item.message}</span>{/if}
					</span>
					<Button size="icon-sm" variant="ghost" disabled={busy} aria-label="{item.file.name} 빼기" onclick={() => (items = items.filter((other) => other !== item))}>
						<X />
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
