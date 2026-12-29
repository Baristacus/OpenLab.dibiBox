import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	server: { host: '127.0.0.1', port: 30100, strictPort: true },
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// 로컬 저장소 업로드와 백업 복원을 위해 요청 크기 기본값(512K)을 늘린다. BODY_SIZE_LIMIT이 있으면 그 값을 쓴다.
			adapter: adapter({ serverOptions: { maxRequestBodySize: 512 * 1024 * 1024 } }),
			// 출처 검사는 src/hooks.server.ts에서 직접 한다. OAuth 토큰 요청은 Origin 없이 폼 형식으로 온다.
			csrf: { trustedOrigins: ['*'] }
		})
	]
});
