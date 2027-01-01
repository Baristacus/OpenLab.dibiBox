<script lang="ts">
	import { usageLine } from '#lib/space.js';
	import { Check, CircleCheck, CircleX, Copy, FileUp, Gauge, Globe, HardDrive, KeyRound, Plus, Stethoscope, Trash2, Wrench } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import FilesPanel from './files-panel.svelte';
	import { copyText } from '#lib/clipboard.js';
	import SecretField from '#lib/components/secret-field.svelte';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import RefreshButton from '#lib/components/common/refresh-button.svelte';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { Button, buttonVariants } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import * as Tabs from '#lib/components/ui/tabs/index.js';
	import { formatSize, formatTime } from '#lib/format.js';

	let { data, form } = $props();
	const bucket = $derived(data.bucket);
	// 다른 버킷으로 옮기면 화면이 재사용되므로 입력 상태를 되돌린다.
	const id = $derived(data.bucket.id);
	let tab = $derived.by(() => {
		void id;
		return 'files';
	});
	let checking = $state(false);
	let adding = $derived.by(() => {
		void id;
		return false;
	});
	let confirmName = $derived.by(() => {
		void id;
		return '';
	});
	const message = $derived(form && 'message' in form ? String(form.message) : '');

	const settings = $derived(
		form && 'key' in form && form.key
			? [
					`S3_ENDPOINT=${data.connection.s3_endpoint}`,
					`S3_REGION=${data.connection.region}`,
					`S3_BUCKET=${bucket.name}`,
					`S3_ACCESS_KEY_ID=${form.key.accessKeyId}`,
					`S3_SECRET_ACCESS_KEY=${form.key.secretAccessKey}`
				].join('\n')
			: ''
	);
	const address = $derived([
		['S3 주소', data.connection.s3_endpoint],
		['리전', data.connection.region],
		['버킷', bucket.name],
		...(bucket.public ? [['공개 주소', data.publicBase]] : [])
	]);
	/** 방금 복사한 값. 같은 버튼에만 표시한다. */
	let copied = $state('');
	async function copy(text: string, what: string) {
		if (!(await copyText(text, what))) return;
		copied = text;
		setTimeout(() => (copied = ''), 1500);
	}

	const usage = $derived(usageLine(bucket.bytes, bucket.quotas.maxSize, data.disk));
	const stats = $derived([
		['용량', usage.text],
		['파일', `${bucket.objects}개`],
		['만든 날', formatTime(Date.parse(bucket.created))]
	]);
	const card = 'rounded-2xl border bg-card p-5 shadow-xs';
	const tile = 'flex size-11 shrink-0 items-center justify-center rounded-xl';
	const navy = 'bg-brand-navy text-white ring-1 ring-white/10';
</script>

<PageHeader title="파일 저장소" crumb={bucket.name} />

<PageBody>
	<section class={['flex shrink-0 flex-wrap items-center gap-x-8 gap-y-4', card]}>
		<div class="flex min-w-0 items-center gap-3">
			<span class={[tile, navy]}><HardDrive class="size-5" /></span>
			<span class="truncate text-lg font-bold">{bucket.name}</span>
			<span class={['shrink-0 rounded-full px-2 py-0.5 text-xs', bucket.storage === 'local' ? 'bg-brand-orange font-semibold text-brand-navy' : 'bg-muted text-muted-foreground']}>{bucket.storage === 'local' ? 'dibiBox' : 'Garage'}</span>
			{#if bucket.public}
				<span class="flex shrink-0 items-center gap-1 rounded-full border border-brand-orange px-2 py-0.5 text-xs"><Globe class="size-3" />공개</span>
			{/if}
		</div>
		<dl class="grid grow grid-cols-2 gap-4 sm:grid-cols-4">
			{#each stats as [label, value] (label)}
				<div class={['border-l pl-3', label === '용량' && 'col-span-2']}>
					<dt class="text-xs text-muted-foreground">{label}</dt>
					<dd class={['font-semibold tabular-nums', label === '용량' && usage.high && 'text-destructive']}>{value}</dd>
				</div>
			{/each}
		</dl>
		<ul class="flex w-full flex-col gap-2 border-t pt-4">
			{#each address as [label, value] (label)}
				<li class="flex items-center gap-3 rounded-lg bg-muted py-1 pr-1 pl-3">
					<span class="w-16 shrink-0 text-xs font-semibold text-muted-foreground">{label}</span>
					<code class="min-w-0 flex-1 text-xs break-all">{value}</code>
					<Button size="icon-sm" variant="ghost" aria-label="{label} 복사" onclick={() => copy(value, label)}>
						{#if copied === value}<Check />{:else}<Copy />{/if}
					</Button>
				</li>
			{/each}
		</ul>
	</section>

	{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
	{#if form && 'saved' in form}<p role="status">용량 제한을 저장했습니다.</p>{/if}
	{#if form && 'deleted' in form}
		<p role="status">{form.deleted ? '키를 삭제했습니다.' : '이 버킷의 권한을 해제했습니다. 키는 Garage에 남아 있습니다.'}</p>
	{/if}

	{#key id}
	<Tabs.Root bind:value={tab} class="gap-4">
		<div class="flex items-center justify-between gap-2">
			<Tabs.List>
				<Tabs.Trigger value="files" class="px-2 sm:px-3"><FileUp class="hidden sm:block" />파일</Tabs.Trigger>
				<Tabs.Trigger value="keys" class="px-2 sm:px-3"><KeyRound class="hidden sm:block" />S3 키</Tabs.Trigger>
				<Tabs.Trigger value="manage" class="px-2 sm:px-3"><Wrench class="hidden sm:block" />설정과 삭제</Tabs.Trigger>
			</Tabs.List>
			{#if tab === 'files'}<RefreshButton />{/if}
		</div>

		<Tabs.Content value="files">
			<FilesPanel {bucket} stored={data.stored} publicBase={data.publicBase} maxUpload={data.maxUpload} {form} />
		</Tabs.Content>

		<Tabs.Content value="keys" class="flex flex-col gap-4">
			{#if settings}
				<section class="flex shrink-0 flex-col gap-3 rounded-2xl border border-brand-orange bg-card p-5">
					<h2 class="text-base font-bold">새 키</h2>
					<p>
						앱의 설정에 옮겨 두세요.
						{bucket.storage === 'local' ? '비밀키는 아래 목록에서 dibiBox 비밀번호를 확인하고 다시 볼 수 있습니다.' : '비밀키는 지금 한 번만 보입니다.'}
					</p>
					<pre class="overflow-auto rounded-lg bg-muted p-3 text-xs">{settings}</pre>
					<Button size="sm" class="self-start" onclick={() => copy(settings, '접속 설정')}>
						{#if copied === settings}<Check />복사했습니다{:else}<Copy />복사{/if}
					</Button>
				</section>
			{/if}

			<section class="flex shrink-0 flex-col gap-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="flex items-center gap-2 text-base font-bold">
						<KeyRound class="size-4" />S3 키 <span class="text-xs font-normal text-muted-foreground">{bucket.keys.length}개</span>
					</h2>
					<Button size="sm" onclick={() => (adding = true)}><Plus />키 만들기</Button>
				</div>
				{#if bucket.keys.length}
					<ul class="grid grid-cols-1 gap-2">
						{#each bucket.keys as key (key.id)}
							<li class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl border bg-card p-4 shadow-xs">
								<span class="flex min-w-40 flex-1 flex-col gap-0.5">
									<span class="truncate font-bold" title={key.name}>{key.name}</span>
									{#if bucket.storage === 'garage'}<code class="truncate text-xs text-muted-foreground">{key.id}</code>{/if}
								</span>
								<span class="text-xs text-muted-foreground">
									{key.write ? (key.read ? '읽기 및 쓰기' : '쓰기') : key.read ? '읽기' : '소유'}{key.managed ? '' : ' · 외부에서 만든 키'}
								</span>
								<form
									method="POST"
									action="?/revoke"
									class="ml-auto"
									{@attach enhance(withLoading(async ({ cancel }) => {
										const ok = await askConfirm(
											key.managed
												? {
														title: `'${key.name}' 키를 삭제할까요?`,
														description: bucket.storage === 'garage' ? '다른 버킷에서도 쓰는 키면 이 버킷의 권한만 해제합니다.' : '이 키를 쓰는 앱은 이 버킷에 접근하지 못합니다.',
														action: '삭제',
														destructive: true
													}
												: { title: `'${key.name}' 키의 이 버킷 권한을 해제할까요?`, description: '키를 쓰는 앱은 이 버킷에 접근하지 못합니다.', action: '권한 해제', destructive: true }
										);
										if (!ok) cancel();
									}))}
								>
									<input type="hidden" name="id" value={key.id} />
									<Button type="submit" size="sm" variant="outline">{key.managed ? '삭제' : '권한 해제'}</Button>
								</form>
								{#if bucket.storage === 'local'}
									<div class="grid w-full gap-2 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center">
										<span class="text-xs font-semibold text-muted-foreground">액세스 키 ID</span>
										<div class="flex min-w-0 items-center gap-2">
											<code class="min-w-0 flex-1 rounded-lg bg-muted px-3 py-2 text-xs break-all">{key.id}</code>
											<Button size="sm" variant="outline" onclick={() => copy(key.id, '액세스 키 ID')}>
												{#if copied === key.id}<Check />{:else}<Copy />{/if}복사
											</Button>
										</div>
										<span class="text-xs font-semibold text-muted-foreground">비밀키</span>
										<SecretField url="/storage/{encodeURIComponent(bucket.name)}/keys" id={key.id} what="비밀키" />
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<p class="rounded-2xl border border-dashed px-4 py-8 text-center text-muted-foreground">이 버킷을 쓰는 키가 없습니다.</p>
				{/if}
			</section>
		</Tabs.Content>

		<Tabs.Content value="manage" class="grid grid-cols-1 gap-4 md:grid-cols-2">
			{#if bucket.storage === 'local'}
				<section class={['flex flex-col gap-4', card]}>
					<div class="flex items-center gap-3">
						<span class={[tile, navy]}><Globe class="size-5" /></span>
						<h2 class="text-base font-bold">공개 읽기 <span class="text-xs font-normal text-muted-foreground">{bucket.public ? '켜짐' : '꺼짐'}</span></h2>
					</div>
					<p class="text-muted-foreground">
						{#if bucket.public}
							'공개 주소' 뒤에 파일 이름을 붙이면 누구나 받을 수 있습니다. 올리기, 지우기, 목록 보기는 키가 필요합니다.
						{:else}
							켜면 주소를 아는 사람은 누구나 파일을 받을 수 있습니다. 블로그나 홈페이지의 이미지에 씁니다.
						{/if}
					</p>
					<form
						method="POST"
						action="?/visibility"
						class="mt-auto"
						{@attach enhance(withLoading(async ({ cancel }) => {
							const ok = await askConfirm(
								bucket.public
									? { title: '공개 읽기를 끌까요?', description: '공개 주소를 쓰는 페이지의 이미지가 보이지 않게 됩니다.', action: '끄기' }
									: { title: '공개 읽기를 켤까요?', description: `'${bucket.name}' 버킷의 모든 파일을 누구나 받을 수 있게 됩니다. 이미 올려 둔 사진과 동영상의 촬영 위치는 지워지지 않습니다.`, action: '켜기' }
							);
							if (!ok) cancel();
						}))}
					>
						<input type="hidden" name="public" value={bucket.public ? 'off' : 'on'} />
						<Button type="submit" variant="outline">{bucket.public ? '끄기' : '켜기'}</Button>
					</form>
				</section>
			{/if}
			{#if bucket.storage === 'garage'}
				<section class={['flex flex-col gap-4', card]}>
					<div class="flex items-center gap-3">
						<span class={[tile, navy]}><Stethoscope class="size-5" /></span>
						<h2 class="text-base font-bold">연결 점검</h2>
					</div>
					<p class="text-muted-foreground">
						잠깐 쓰는 키를 만들어 작은 파일을 올리고 받고 지운 뒤 키를 삭제합니다. dibiBox 서버에서 S3 주소로 접속합니다.
					</p>
					{#if form && 'steps' in form && form.steps}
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
					<form
						method="POST"
						action="?/check"
						class="mt-auto"
						{@attach enhance(withLoading(() => {
							checking = true;
							return async ({ update }) => {
								await update();
								checking = false;
							};
						}))}
					>
						<Button type="submit" variant="outline" disabled={checking}>{checking ? '점검 중' : '점검하기'}</Button>
					</form>
				</section>
			{/if}
			<section class={['flex flex-col gap-4', card]}>
				<div class="flex items-center gap-3">
					<span class={[tile, navy]}><Gauge class="size-5" /></span>
					<h2 class="text-base font-bold">용량 제한</h2>
				</div>
				{#key `${id}:${bucket.quotas.maxSize}:${bucket.quotas.maxObjects}`}
					<form method="POST" action="?/quotas" {@attach enhance(withLoading(() => ({ update }) => update({ reset: false })))} class="grid gap-3">
						<div class="grid gap-2">
							<Label for="maxSize">최대 크기(GB)</Label>
							<Input id="maxSize" name="maxSize" type="number" min="0" step="any" placeholder="제한 없음" value={bucket.quotas.maxSize ? bucket.quotas.maxSize / 1024 ** 3 : ''} />
						</div>
						<div class="grid gap-2">
							<Label for="maxObjects">최대 파일 수</Label>
							<Input id="maxObjects" name="maxObjects" type="number" min="0" step="1" placeholder="제한 없음" value={bucket.quotas.maxObjects ?? ''} />
						</div>
						<p class="text-xs text-muted-foreground">0이나 빈 값이면 제한이 없습니다.</p>
						<Button type="submit" variant="outline" class="justify-self-start">저장</Button>
					</form>
				{/key}
			</section>

			<section class="flex flex-col gap-4 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 md:col-span-2">
				<div class="flex items-center gap-3">
					<span class={[tile, 'bg-destructive/10 text-destructive']}><Trash2 class="size-5" /></span>
					<h2 class="text-base font-bold">삭제</h2>
				</div>
				<p class="text-muted-foreground">비어 있는 버킷만 지울 수 있습니다. 파일은 파일 탭이나 S3 도구로 먼저 지우세요.</p>
				<AlertDialog.Root onOpenChange={() => (confirmName = '')}>
					<AlertDialog.Trigger class={buttonVariants({ variant: 'destructive', class: 'mt-auto self-start' })}>
						<Trash2 />버킷 삭제
					</AlertDialog.Trigger>
					<AlertDialog.Content>
						<form method="POST" action="?/delete" {@attach enhance(withLoading())} class="grid gap-4">
							<AlertDialog.Header>
								<AlertDialog.Title>{bucket.name} 버킷을 삭제할까요?</AlertDialog.Title>
								<AlertDialog.Description>
									확인하려면 버킷 이름 <strong>{bucket.name}</strong>을 입력하세요.
								</AlertDialog.Description>
							</AlertDialog.Header>
							<Input name="confirm" bind:value={confirmName} autocomplete="off" aria-label="버킷 이름 확인" />
							{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
							<AlertDialog.Footer>
								<AlertDialog.Cancel type="button">취소</AlertDialog.Cancel>
								<Button type="submit" variant="destructive" disabled={confirmName !== bucket.name}>삭제</Button>
							</AlertDialog.Footer>
						</form>
					</AlertDialog.Content>
				</AlertDialog.Root>
			</section>
		</Tabs.Content>
	</Tabs.Root>
	{/key}
</PageBody>

<Dialog.Root bind:open={adding}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>S3 키 만들기</Dialog.Title>
			<Dialog.Description>이 버킷에만 권한을 주는 키를 만듭니다.</Dialog.Description>
		</Dialog.Header>
		<form
			method="POST"
			action="?/issue"
			{@attach enhance(withLoading(() => async ({ result, update }) => {
				if (result.type === 'success') adding = false;
				await update();
			}))}
			class="grid gap-4"
		>
			<div class="grid gap-2">
				<Label for="key-name">이름</Label>
				<Input id="key-name" name="name" autocomplete="off" placeholder="예: blog-server" maxlength={60} required />
			</div>
			<div class="grid gap-2">
				<Label for="key-permission">권한</Label>
				<NativeSelect id="key-permission" name="permission">
					<NativeSelectOption value="rw">읽기 및 쓰기</NativeSelectOption>
					<NativeSelectOption value="ro">읽기</NativeSelectOption>
				</NativeSelect>
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit">만들기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
