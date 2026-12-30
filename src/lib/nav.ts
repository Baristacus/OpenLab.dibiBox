import { BookOpenText, Database, HardDrive, Settings } from '@lucide/svelte';

export const sections = [
	{ href: '/databases', label: '데이터베이스', icon: Database },
	{ href: '/storage', label: '파일 저장소', icon: HardDrive }
] as const;

export const guideLink = { href: '/guide', label: '사용 설명서', icon: BookOpenText } as const;

export const settingsLink = { href: '/settings', label: '설정', icon: Settings } as const;
