<script lang="ts">
	import { ExternalLink, HardDrive, LogOut, Plus } from '@lucide/svelte';
	import { page } from '$app/state';
	import Logo from '#lib/components/logo.svelte';
	import NewDatabaseDialog from '#lib/components/new-database-dialog.svelte';
	import * as Sidebar from '#lib/components/ui/sidebar/index.js';
	import { docsLink, sections, securityLink } from '#lib/nav.js';

	let { data, children } = $props();
	let creating = $state(false);
	// 메뉴 아이콘은 로고처럼 둥근 사각형 바탕에 올린다.
	const tile = 'flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-white ring-1 ring-white/10';
</script>

{#snippet item(link: (typeof sections)[number] | typeof docsLink | typeof securityLink)}
	{const active = $derived(page.url.pathname === link.href)}
	{const sidebar = Sidebar.useSidebar()}
	<Sidebar.MenuItem>
		<Sidebar.MenuButton isActive={active} class="h-10">
			{#snippet child({ props })}
				<a
					{...props}
					href={link.href}
					aria-current={active ? 'page' : undefined}
					target={link.href === docsLink.href ? '_blank' : undefined}
					rel={link.href === docsLink.href ? 'noopener' : undefined}
					onclick={() => sidebar.setOpenMobile(false)}
				>
					<span class={tile}><link.icon /></span>
					<span class={active ? 'font-semibold' : undefined}>{link.label}</span>
					{#if link.href === docsLink.href}
						<ExternalLink class="ml-auto text-muted-foreground" aria-hidden="true" />
						<span class="sr-only">(새 탭에서 열림)</span>
					{/if}
				</a>
			{/snippet}
		</Sidebar.MenuButton>
		{#if link.href === '/databases'}
			<Sidebar.MenuAction
				class="top-2! right-2 size-6 rounded-md bg-brand-orange text-brand-navy hover:bg-brand-orange/80 hover:text-brand-navy"
				aria-label="새 데이터베이스 만들기"
				title="새 데이터베이스 만들기"
				onclick={() => {
					sidebar.setOpenMobile(false);
					creating = true;
				}}
			>
				<Plus />
			</Sidebar.MenuAction>
		{/if}
	</Sidebar.MenuItem>
{/snippet}

{#if data.account}
	<Sidebar.Provider class="h-svh min-h-0">
		<Sidebar.Root variant="inset">
			<Sidebar.Header class="mb-3 p-0">
				<a href="/databases" class="flex h-12 items-center px-4">
					<Logo class="text-xl tracking-wide" markClass="size-8" />
				</a>
			</Sidebar.Header>
			<Sidebar.Content class="no-scrollbar scroll-fade gap-0">
				<Sidebar.Group>
					<Sidebar.Menu class="gap-2">
						{#each sections as link (link.href)}
							{@render item(link)}
						{/each}
						{const sidebar = Sidebar.useSidebar()}
						{#if data.databaseNames.length}
							<Sidebar.MenuSub class="mr-0 ml-5.5 gap-1">
								{#each data.databaseNames as name (name)}
									{const active = $derived(page.url.pathname === `/databases/${name}`)}
									<Sidebar.MenuSubItem>
										<Sidebar.MenuSubButton isActive={active}>
											{#snippet child({ props })}
												<a
													{...props}
													href="/databases/{name}"
													title={name}
													aria-current={active ? 'page' : undefined}
													onclick={() => sidebar.setOpenMobile(false)}
												>
													<span>{name}</span>
												</a>
											{/snippet}
										</Sidebar.MenuSubButton>
									</Sidebar.MenuSubItem>
								{/each}
							</Sidebar.MenuSub>
						{/if}
						<!-- 아직 화면이 없어 메뉴 자리만 둔다. -->
						<Sidebar.MenuItem>
							<Sidebar.MenuButton class="h-10">
								{#snippet child({ props })}
									<button {...props} type="button" disabled>
										<span class={tile}><HardDrive /></span>
										<span>파일 저장소</span>
										<span class="ml-auto shrink-0 text-xs text-muted-foreground">준비 중</span>
									</button>
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					</Sidebar.Menu>
				</Sidebar.Group>
			</Sidebar.Content>
			<Sidebar.Footer class="mt-3">
				<Sidebar.Menu class="gap-2">
					{@render item(securityLink)}
					{@render item(docsLink)}
					<Sidebar.MenuItem>
						<form method="POST" action="/logout">
							<Sidebar.MenuButton class="h-10">
								{#snippet child({ props })}
									<button {...props} type="submit">
										<span class={tile}><LogOut /></span>
										<span>로그아웃</span>
										<span class="ml-auto truncate text-xs text-muted-foreground">{data.account?.name}</span>
									</button>
								{/snippet}
							</Sidebar.MenuButton>
						</form>
					</Sidebar.MenuItem>
				</Sidebar.Menu>
			</Sidebar.Footer>
		</Sidebar.Root>
		<Sidebar.Inset class="min-h-0 min-w-0 overflow-hidden md:border">
			{@render children()}
		</Sidebar.Inset>
	</Sidebar.Provider>
	<NewDatabaseDialog bind:open={creating} />
{:else}
	{@render children()}
{/if}
