import { BookOpenText, Database, HardDrive, ShieldCheck } from '@lucide/svelte';

export const sections = [
	{ href: '/databases', label: '데이터베이스', icon: Database },
	{ href: '/storage', label: '파일 저장소', icon: HardDrive }
] as const;

// 문서 화면은 SvelteKit 화면이 아니고, 보면서 작업할 수 있게 새 탭으로 연다.
export const docsLink = { href: '/api/docs', label: 'API 문서', icon: BookOpenText } as const;

export const securityLink = { href: '/security', label: '보안', icon: ShieldCheck } as const;
