<script lang="ts">
	import { enhance } from '$app/forms';
	import Logo from '#lib/components/logo.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label } from '#lib/components/ui/label/index.js';

	let { data, form } = $props();
</script>

<svelte:head><title>{data.setup ? '처음 설정' : '로그인'} · dibiBox</title></svelte:head>

<main class="flex min-h-svh items-center justify-center p-4">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<Logo class="justify-center gap-3 text-xl tracking-wider" markClass="size-9" />
		<div class="rounded-xl border bg-card p-6 shadow-sm">
			<p class="mb-4 text-muted-foreground">
				{data.setup ? '처음 쓰는 계정을 만듭니다. 계정 이름은 데이터베이스 주소에 들어갑니다.' : '관리 화면에 로그인합니다.'}
			</p>
		<form method="POST" {@attach enhance()} class="grid gap-4">
			<div class="grid gap-2">
				<Label for="name">계정 이름</Label>
				<Input id="name" name="name" autocomplete="username" autocapitalize="none" required />
			</div>
			<div class="grid gap-2">
				<Label for="password">비밀번호</Label>
				<Input
					id="password"
					name="password"
					type="password"
					autocomplete={data.setup ? 'new-password' : 'current-password'}
					minlength={data.setup ? 8 : undefined}
					required
				/>
			</div>
			{#if data.setup}
				<div class="grid gap-2">
					<Label for="confirm">비밀번호 확인</Label>
					<Input id="confirm" name="confirm" type="password" autocomplete="new-password" required />
				</div>
			{/if}
			{#if form?.message}<p class="text-sm text-destructive" role="alert">{form.message}</p>{/if}
			<Button type="submit">{data.setup ? '계정 만들기' : '로그인'}</Button>
		</form>
		</div>
	</div>
</main>
