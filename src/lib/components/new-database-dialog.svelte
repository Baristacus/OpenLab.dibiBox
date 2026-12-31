<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '#lib/components/ui/button/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	let { open = $bindable(false) }: { open?: boolean } = $props();
	const uid = $props.id();
	let message = $state('');
	let nameValid = $state(false);
</script>

<!-- 사이드바와 데이터베이스 목록에서 함께 쓴다. 어느 화면에서 열어도 /databases 의 액션으로 보낸다. -->
<Dialog.Root bind:open onOpenChange={() => (message = '')}>
	<Dialog.Content>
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
				open = false;
				await update();
			})}
			class="grid gap-4"
		>
			<div class="grid gap-2">
				<Label for="{uid}-name">이름</Label>
				<NameInput kind="database" bind:valid={nameValid} id="{uid}-name" name="name" autocomplete="off" placeholder="예: blog" autocapitalize="none" required />
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" disabled={!nameValid}>만들기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
