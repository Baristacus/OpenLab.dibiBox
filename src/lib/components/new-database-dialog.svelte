<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '#lib/components/ui/button/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { copyText } from '#lib/clipboard.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	let { open = $bindable(false) }: { open?: boolean } = $props();
	const uid = $props.id();
	let message = $state('');
	let nameValid = $state(false);
	let kind = $state('normal');
	/** 암호 DB의 마스터 계정을 dibiBox 계정과 다르게 정한다 */
	let custom = $state(false);
	let account = $derived<string>(page.data.account?.name ?? '');
	/** 암호 DB를 만든 뒤 한 번만 보여 주는 복구 키 */
	let made = $state<{ name: string; recoveryKey: string } | null>(null);
	let copied = $state(false);

	function reset() {
		message = '';
		kind = 'normal';
		custom = false;
		made = null;
		copied = false;
	}

	async function finish() {
		const name = made!.name;
		open = false;
		reset();
		await goto(`/databases/${name}`);
	}
</script>

<!-- 사이드바와 데이터베이스 목록에서 함께 쓴다. 어느 화면에서 열어도 /databases 의 액션으로 보낸다. -->
<Dialog.Root bind:open onOpenChange={() => reset()}>
	<!-- 복구 키를 보여 주는 동안에는 바깥을 눌러도 닫지 않는다. -->
	<Dialog.Content onInteractOutside={(event) => made && event.preventDefault()}>
		{#if made}
		<Dialog.Header>
			<Dialog.Title>마스터 계정의 복구 키를 보관하세요</Dialog.Title>
			<Dialog.Description>
				지금 한 번만 보여 줍니다. 비밀번호를 잊으면 이 키로 새로 정합니다. 비밀번호, 복구 키, MCP용 키를 모두 잃으면 데이터를 되살릴 수 없습니다.
			</Dialog.Description>
		</Dialog.Header>
		<code class="rounded-lg bg-muted p-3 text-sm break-all">{made.recoveryKey}</code>
		<Dialog.Footer>
			<Button variant="outline" onclick={async () => (copied = await copyText(made!.recoveryKey, '복구 키'))}>
				{copied ? '복사됨' : '복사'}
			</Button>
			<Button onclick={finish}>보관했습니다</Button>
		</Dialog.Footer>
		{:else}
		<Dialog.Header>
			<Dialog.Title>새 데이터베이스</Dialog.Title>
			<Dialog.Description>영문 소문자, 숫자, 하이픈(-)을 씁니다.</Dialog.Description>
		</Dialog.Header>
		<form
			method="POST"
			action="/databases?/create"
			{@attach enhance(() => async ({ result, update }) => {
				// 다른 화면에서 보낸 액션의 오류는 화면의 form 에 담기지 않아 여기서 받는다.
				if (result.type === 'failure') {
					message = String(result.data?.message ?? '만들지 못했습니다.');
					return;
				}
				message = '';
				if (result.type === 'success' && result.data?.recoveryKey) {
					made = result.data as { name: string; recoveryKey: string };
					await invalidateAll();
					return;
				}
				open = false;
				await update();
			})}
			class="grid gap-4"
		>
			<div class="grid gap-2">
				<Label for="{uid}-name">이름</Label>
				<NameInput kind="database" bind:valid={nameValid} id="{uid}-name" name="name" autocomplete="off" placeholder="예: blog" autocapitalize="none" required />
			</div>
			<div class="grid gap-2">
				<Label for="{uid}-kind">종류</Label>
				<NativeSelect.Root id="{uid}-kind" name="kind" bind:value={kind} autocomplete="off" class="w-full">
					<NativeSelect.Option value="normal">일반 DB</NativeSelect.Option>
					<NativeSelect.Option value="vault">암호 DB</NativeSelect.Option>
				</NativeSelect.Root>
			</div>
			{#if kind === 'vault'}
				<p class="text-xs text-muted-foreground">
					데이터를 잠가 저장해 관리자도 볼 수 없습니다. <strong>마스터 계정</strong>을 지금 만듭니다. 아이디는 바꿀 수 없고 계정도 지울 수 없습니다.
				</p>
				{#if custom}
					<div class="grid gap-2">
						<Label for="{uid}-login">마스터 아이디 또는 이메일</Label>
						<NameInput kind="login" id="{uid}-login" name="login" autocomplete="off" autocapitalize="none" placeholder="영문, 숫자 4자 이상" required />
					</div>
					<div class="grid gap-2">
						<Label for="{uid}-password">마스터 비밀번호</Label>
						<Input id="{uid}-password" name="password" type="password" autocomplete="new-password" minlength={8} placeholder="영문과 숫자를 넣어 8자 이상" required />
					</div>
					<div class="grid gap-2">
						<Label for="{uid}-confirm">마스터 비밀번호 확인</Label>
						<Input id="{uid}-confirm" name="confirm" type="password" autocomplete="new-password" required />
					</div>
				{:else}
					<div class="grid gap-2">
						<Label for="{uid}-account-password">dibiBox 비밀번호</Label>
						<Input id="{uid}-account-password" name="password" type="password" autocomplete="current-password" required />
						<p class="text-xs text-muted-foreground">
							마스터 아이디는 <strong>{account}</strong>, 비밀번호는 지금의 dibiBox 비밀번호가 됩니다. 나중에 dibiBox 비밀번호를 바꿔도 이 암호 DB의 비밀번호는 바뀌지 않습니다.
						</p>
					</div>
				{/if}
				<label class="flex items-center gap-2">
					<input type="checkbox" name="custom" bind:checked={custom} autocomplete="off" />다른 마스터 계정 사용
				</label>
			{/if}
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" disabled={!nameValid}>만들기</Button>
			</Dialog.Footer>
		</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
