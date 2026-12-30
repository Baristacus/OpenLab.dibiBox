<script lang="ts">
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { answerConfirm, confirmation } from '#lib/confirm.svelte.js';
</script>

<!-- Esc나 바깥에서 닫으면 취소로 본다. -->
<AlertDialog.Root bind:open={() => confirmation.open, (open) => open || answerConfirm(false)}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="break-all">{confirmation.question.title}</AlertDialog.Title>
			{#if confirmation.question.description}
				<AlertDialog.Description>{confirmation.question.description}</AlertDialog.Description>
			{/if}
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel type="button">취소</AlertDialog.Cancel>
			<AlertDialog.Action
				type="button"
				variant={confirmation.question.destructive ? 'destructive' : 'default'}
				onclick={() => answerConfirm(true)}
			>
				{confirmation.question.action}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
