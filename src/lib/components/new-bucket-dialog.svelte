<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '#lib/components/ui/button/index.js';
	import NameInput from '#lib/components/name-input.svelte';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { withLoading } from '#lib/pending.svelte.js';

	let { open = $bindable(false), garage }: { open?: boolean; /** Garage에도 만들 수 있는지 */ garage: boolean } = $props();
	const uid = $props.id();
	let message = $state('');
	let nameValid = $state(false);
</script>

<!-- 사이드바와 파일 저장소 목록에서 함께 쓴다. 어느 화면에서 열어도 /storage 의 액션으로 보낸다. -->
<Dialog.Root bind:open onOpenChange={() => (message = '')}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>새 버킷</Dialog.Title>
			<Dialog.Description>영문 소문자, 숫자, 하이픈(-), 점(.)으로 3~63자입니다.</Dialog.Description>
		</Dialog.Header>
		<form
			method="POST"
			action="/storage?/create"
			{@attach enhance(withLoading(() => async ({ result, update }) => {
				// 다른 화면에서 보낸 액션의 오류는 화면의 form 에 담기지 않아 여기서 받는다.
				if (result.type === 'failure') {
					message = String(result.data?.message ?? '만들지 못했습니다.');
					return;
				}
				message = '';
				open = false;
				await update();
			}))}
			class="grid gap-4"
		>
			{#if garage}
				<div class="grid gap-2">
					<Label for="{uid}-bucket-target">저장 위치</Label>
					<NativeSelect id="{uid}-bucket-target" name="target">
						<NativeSelectOption value="local">dibiBox (이 서버)</NativeSelectOption>
						<NativeSelectOption value="garage">Garage</NativeSelectOption>
					</NativeSelect>
				</div>
			{/if}
			<div class="grid gap-2">
				<Label for="{uid}-bucket-name">이름</Label>
				<NameInput kind="bucket" bind:valid={nameValid} id="{uid}-bucket-name" name="name" autocomplete="off" autocapitalize="none" placeholder="예: blog-images" required />
			</div>
			<div class="grid gap-2">
				<Label for="{uid}-bucket-max-size">용량 제한(GB)</Label>
				<Input id="{uid}-bucket-max-size" name="maxSize" type="number" min="0" step="any" value="1" placeholder="제한 없음" />
				<p class="text-xs text-muted-foreground">0이나 빈 값이면 제한이 없습니다. 나중에 바꿀 수 있습니다.</p>
			</div>
			{#if message}<p class="text-destructive" role="alert">{message}</p>{/if}
			<Dialog.Footer>
				<Button type="submit" disabled={!nameValid}>만들기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
