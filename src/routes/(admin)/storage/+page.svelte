<script lang="ts">
	import { ChevronRight, HardDrive, KeyRound, Plus, Unplug } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { withLoading } from '#lib/pending.svelte.js';
	import { askConfirm } from '#lib/confirm.svelte.js';
	import EmptyState from '#lib/components/common/empty-state.svelte';
	import PageBody from '#lib/components/common/page-body.svelte';
	import PageHeader from '#lib/components/common/page-header.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { formatSize } from '#lib/format.js';

	let { data, form } = $props();
	let creating = $state(false);
	const message = $derived(form && 'message' in form ? String(form.message) : '');
	const connecting = $derived(!!message && !creating);
	const card = 'rounded-2xl border bg-card p-5 shadow-xs';
	const tile = 'flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white ring-1 ring-white/10';
</script>

<PageHeader title="파일 저장소" description="버킷 {data.buckets.length}개">
	{#snippet actions()}
		<Button size="sm" onclick={() => (creating = true)}><Plus />새 버킷</Button>
	{/snippet}
</PageHeader>

<PageBody>
	{#if data.problem}<p class="text-destructive" role="alert">Garage: {data.problem}</p>{/if}
	{#if data.buckets.length}
		<ul class="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
			{#each data.buckets as bucket (bucket.id)}
				<li>
					<a
						href="/storage/{bucket.ref}"
						class="group flex h-full flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs transition-colors hover:border-brand-orange/60 focus-visible:border-brand-orange"
					>
						<div class="flex items-center gap-3">
							<span class={tile}><HardDrive class="size-5" /></span>
							<span class="truncate text-base font-bold" title={bucket.name}>{bucket.name}</span>
							<span class={['shrink-0 rounded-full px-2 py-0.5 text-xs', bucket.storage === 'local' ? 'bg-brand-orange font-semibold text-brand-navy' : 'bg-muted text-muted-foreground']}>{bucket.storage === 'local' ? 'dibiBox' : 'Garage'}</span>
								{#if bucket.public}
									<span class="shrink-0 rounded-full border border-brand-orange px-2 py-0.5 text-xs">공개</span>
								{/if}
							<ChevronRight class="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-orange" />
						</div>
						<div class="flex gap-4 text-muted-foreground">
							<span>파일 {bucket.objects}개</span>
							<span class="flex items-center gap-1.5"><KeyRound class="size-4" />키 {bucket.keys.length}개</span>
						</div>
						<div class="flex items-end justify-between gap-2 border-t pt-3">
							<span class="text-lg font-semibold tabular-nums">{formatSize(bucket.bytes)}</span>
							<span class="text-xs text-muted-foreground">
								{bucket.quotas.maxSize ? `제한 ${formatSize(bucket.quotas.maxSize)}` : '용량 제한 없음'}
							</span>
						</div>
					</a>
				</li>
			{/each}
		</ul>
	{:else}
		<EmptyState icon={HardDrive} message="버킷이 없습니다. 오른쪽 위의 '새 버킷'으로 만드세요." />
	{/if}


	{#if data.connection}
		<section class={['mt-auto flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3', card]}>
			<dl class="grid min-w-0 grow gap-1 text-xs">
				<div class="flex gap-2"><dt class="w-16 shrink-0 text-muted-foreground">S3 주소</dt><dd class="truncate">{data.connection.s3_endpoint}</dd></div>
				<div class="flex gap-2"><dt class="w-16 shrink-0 text-muted-foreground">관리 API</dt><dd class="truncate">{data.connection.admin_url}</dd></div>
				<div class="flex gap-2"><dt class="w-16 shrink-0 text-muted-foreground">리전</dt><dd>{data.connection.region}</dd></div>
			</dl>
			<form
				method="POST"
				action="?/disconnect"
				{@attach enhance(withLoading(async ({ cancel }) => {
					const ok = await askConfirm({ title: '저장소 연결을 끊을까요?', description: 'Garage의 버킷, 파일, 키는 남고, 파일 관리용 dibibox-files 키만 삭제합니다.', action: '연결 끊기', destructive: true });
					if (!ok) cancel();
				}))}
			>
				<Button type="submit" size="sm" variant="outline"><Unplug />연결 끊기</Button>
			</form>
		</section>
	{:else}
		<details class={['mt-auto shrink-0', card]} open={connecting}>
			<summary class="flex cursor-pointer items-center gap-3">
				<span class={tile}><HardDrive class="size-5" /></span>
				<span class="flex flex-col">
					<span class="text-base font-bold">Garage 연결 (선택)</span>
					<span class="text-xs text-muted-foreground">연결하면 버킷을 Garage에도 만들 수 있습니다. 지금 버킷은 그대로 남습니다.</span>
				</span>
			</summary>
			<div class="mt-4 flex flex-col gap-4">
			<p class="text-muted-foreground">
				Garage v2의 관리 API로 버킷과 키를 만듭니다. 파일은 Garage에 저장되며 dibiBox를 거치지 않습니다.
			</p>
			<form method="POST" action="?/connect" {@attach enhance(withLoading(() => ({ update }) => update({ reset: false })))} class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
				<div class="grid gap-2">
					<Label for="s3Endpoint">S3 주소</Label>
					<Input id="s3Endpoint" name="s3Endpoint" type="url" placeholder="https://s3.example.com" autocomplete="off" required />
					<p class="text-xs text-muted-foreground">앱이 파일을 올리고 받을 주소입니다.</p>
				</div>
				<div class="grid gap-2">
					<Label for="region">리전</Label>
					<Input id="region" name="region" value="garage" autocomplete="off" />
					<p class="text-xs text-muted-foreground">Garage 설정의 s3_region 값입니다.</p>
				</div>
				<div class="grid gap-2">
					<Label for="adminUrl">관리 API 주소</Label>
					<Input id="adminUrl" name="adminUrl" type="url" placeholder="http://127.0.0.1:3903" autocomplete="off" required />
					<p class="text-xs text-muted-foreground">
						dibiBox 서버에서 접속할 수 있으면 됩니다. 인터넷에는 열지 마세요. 다른 컴퓨터라면 HTTPS나 내부망을 쓰세요.
					</p>
				</div>
				<div class="grid gap-2">
					<Label for="adminToken">관리 토큰</Label>
					<Input id="adminToken" name="adminToken" type="password" autocomplete="off" required />
					<p class="text-xs text-muted-foreground">필요한 권한만 가진 토큰을 만들어 넣습니다. 암호화해 저장합니다.</p>
				</div>
				<details class="lg:col-span-2">
					<summary class="text-muted-foreground">토큰 만드는 명령</summary>
					<pre class="mt-2 rounded-lg bg-muted p-3 text-xs wrap-anywhere whitespace-pre-wrap">garage admin-token create \
  --scope ListBuckets,GetBucketInfo,CreateBucket,UpdateBucket,DeleteBucket,GetKeyInfo,CreateKey,DeleteKey,AllowBucketKey,DenyBucketKey \
  dibibox</pre>
				</details>
				{#if message}<p class="text-destructive lg:col-span-2" role="alert">{message}</p>{/if}
				<Button type="submit" class="justify-self-start">연결</Button>
			</form>
			</div>
		</details>
	{/if}
</PageBody>

<Dialog.Root bind:open={creating}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>새 버킷</Dialog.Title>
			<Dialog.Description>영문 소문자, 숫자, 하이픈(-), 점(.)으로 3~63자입니다.</Dialog.Description>
		</Dialog.Header>
		<form method="POST" action="?/create" {@attach enhance(withLoading(() => ({ update }) => update({ reset: false })))} class="grid gap-4">
			{#if data.connection && !data.problem}
				<div class="grid gap-2">
					<Label for="bucket-target">저장 위치</Label>
					<NativeSelect id="bucket-target" name="target">
						<NativeSelectOption value="local">dibiBox (이 서버)</NativeSelectOption>
						<NativeSelectOption value="garage">Garage</NativeSelectOption>
					</NativeSelect>
				</div>
			{/if}
			<div class="grid gap-2">
				<Label for="bucket-name">이름</Label>
				<Input id="bucket-name" name="name" autocomplete="off" autocapitalize="none" placeholder="예: blog-images" required />
			</div>
			<div class="grid gap-2">
				<Label for="bucket-max-size">용량 제한(GB)</Label>
				<Input id="bucket-max-size" name="maxSize" type="number" min="0" step="any" value="1" placeholder="제한 없음" />
				<p class="text-xs text-muted-foreground">0이나 빈 값이면 제한이 없습니다. 나중에 바꿀 수 있습니다.</p>
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit">만들기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
