<script lang="ts">
	import { Lock, LogOut, Plus } from '@lucide/svelte';
	import { navigating, page } from '$app/state';
	import NavigationProgress from '#lib/components/common/navigation-progress.svelte';
	import Logo from '#lib/components/logo.svelte';
	import NewBucketDialog from '#lib/components/new-bucket-dialog.svelte';
	import NewDatabaseDialog from '#lib/components/new-database-dialog.svelte';
	import * as Sidebar from '#lib/components/ui/sidebar/index.js';
	import { guideLink, sections, settingsLink } from '#lib/nav.js';

	let { data, children } = $props();
	let creating = $state(false);
	let creatingBucket = $state(false);
	// + 버튼이 붙는 메뉴
	const create = {
		'/databases': { label: '새 데이터베이스 만들기', open: () => (creating = true) },
		'/storage': { label: '새 버킷 만들기', open: () => (creatingBucket = true) }
	} as const;
	// 메뉴 아이콘은 로고처럼 둥근 사각형 바탕에 올린다.
	const tile = 'flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-white ring-1 ring-white/10';
</script>

{#snippet item(link: (typeof sections)[number] | typeof guideLink | typeof settingsLink)}
	{const active = $derived(page.url.pathname === link.href)}
	{const sidebar = Sidebar.useSidebar()}
	<Sidebar.MenuItem>
		<Sidebar.MenuButton isActive={active} class="h-10">
			{#snippet child({ props })}
				<a
					{...props}
					href={link.href}
					aria-current={active ? 'page' : undefined}
					onclick={() => sidebar.setOpenMobile(false)}
				>
					<span class={tile}><link.icon /></span>
					<span class={active ? 'font-semibold' : undefined}>{link.label}</span>
				</a>
			{/snippet}
		</Sidebar.MenuButton>
		{#if link.href === '/databases' || link.href === '/storage'}
			{const action = $derived(create[link.href])}
			<Sidebar.MenuAction
				class="top-2! right-2 size-6 rounded-md bg-brand-orange text-brand-navy hover:bg-brand-orange/80 hover:text-brand-navy"
				aria-label={action.label}
				title={action.label}
				onclick={() => {
					sidebar.setOpenMobile(false);
					action.open();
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
						{const sidebar = Sidebar.useSidebar()}
						{#each sections as link (link.href)}
							{@render item(link)}
							{const children = $derived(
								link.href === '/databases'
									? data.databaseNames.map((name) => ({ href: `/databases/${name}`, name, local: false, vault: data.vaultNames.includes(name) }))
									: data.buckets.map((bucket) => ({ href: `/storage/${bucket.ref}`, name: bucket.name, local: bucket.local, vault: false }))
							)}
							{#if children.length}
								<Sidebar.MenuSub class="mr-0 ml-5.5 gap-1">
									{#each children as entry (entry.href)}
										{const active = $derived(page.url.pathname === entry.href)}
										<Sidebar.MenuSubItem>
											<Sidebar.MenuSubButton isActive={active}>
												{#snippet child({ props })}
													<a
														{...props}
														href={entry.href}
														title={entry.name}
														aria-current={active ? 'page' : undefined}
														onclick={() => sidebar.setOpenMobile(false)}
													>
														<span class="truncate">{entry.name}</span>
														{#if entry.local}
															<span class="ml-auto shrink-0 rounded-full bg-brand-orange px-1.5 text-[10px] leading-4 font-semibold text-brand-navy">dibiBox</span>
														{/if}
														{#if entry.vault}
															<Lock class="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
															<span class="sr-only">암호 DB</span>
														{/if}
													</a>
												{/snippet}
											</Sidebar.MenuSubButton>
										</Sidebar.MenuSubItem>
									{/each}
								</Sidebar.MenuSub>
							{/if}
						{/each}
					</Sidebar.Menu>
				</Sidebar.Group>
			</Sidebar.Content>
			<Sidebar.Footer class="mt-3">
				<Sidebar.Menu class="gap-2">
					{@render item(guideLink)}
					{@render item(settingsLink)}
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
		<Sidebar.Inset class="min-h-0 min-w-0 overflow-hidden md:border" aria-busy={!!navigating.to}>
			{@render children()}
			<NavigationProgress />
		</Sidebar.Inset>
	</Sidebar.Provider>
	<NewDatabaseDialog bind:open={creating} />
	<NewBucketDialog bind:open={creatingBucket} garage={data.garage} />
{:else}
	{@render children()}
{/if}
