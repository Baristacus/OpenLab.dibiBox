<script lang="ts">
	import Logo from '#lib/components/logo.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
	import * as NativeSelect from '#lib/components/ui/native-select/index.js';

	let { data } = $props();
</script>

<svelte:head><title>접속 허용 · dibiBox</title></svelte:head>

<main class="flex min-h-svh items-center justify-center p-4">
	<div class="flex w-full max-w-sm flex-col gap-6">
		<Logo class="justify-center gap-3 text-xl tracking-wider" markClass="size-9" />
		<div class="rounded-xl border bg-card p-6 shadow-sm">
			{#if data.request}
				{const request = $derived(data.request)}
				<h1 class="text-base font-bold break-all">{request.client}</h1>
				<p class="mt-1 text-muted-foreground">
					<strong class="break-all text-foreground">{request.database}</strong> 데이터베이스에 접속하려고 합니다.
				</p>
				<dl class="my-4 grid gap-1 rounded-lg bg-muted px-3 py-2 text-xs">
					{#if request.publisher}
						<div class="flex justify-between gap-2"><dt>앱 정보 주소</dt><dd class="break-all">{request.publisher}</dd></div>
					{/if}
					<div class="flex justify-between gap-2"><dt>허용하면 돌아갈 곳</dt><dd class="break-all">{request.returnTo}</dd></div>
				</dl>
				<p class="mb-4 text-xs text-muted-foreground">
					앱 이름은 앱이 스스로 밝힌 것입니다. 직접 연결을 시작한 경우에만 허용하세요.
					{#if request.local}이 컴퓨터에서 실행 중인 프로그램으로 돌아갑니다.{/if}
				</p>
				<form method="POST" class="grid gap-4">
					<div class="grid gap-2">
						<Label for="permission">권한</Label>
						<NativeSelect.Root id="permission" name="permission" autocomplete="off" class="w-full">
							<NativeSelect.Option value="ro">읽기</NativeSelect.Option>
							<NativeSelect.Option value="rw">
								읽기 및 쓰기{request.wantsWrite ? ' (앱이 요청함)' : ''}
							</NativeSelect.Option>
						</NativeSelect.Root>
					</div>
					<div class="grid grid-cols-2 gap-2">
						<Button type="submit" name="decision" value="deny" variant="outline">거절</Button>
						<Button type="submit" name="decision" value="allow">허용</Button>
					</div>
				</form>
			{:else}
				<h1 class="text-base font-bold">접속을 허용할 수 없습니다</h1>
				<p class="mt-2 text-destructive" role="alert">{data.message}</p>
			{/if}
		</div>
	</div>
</main>
