import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-bun';
import { sveltekit } from '@sveltejs/kit/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

/** 암호 DB의 자식 프로세스 코드를 하나로 묶어 빌드에 싣는다. */
const vaultChild: Plugin = {
	name: 'dibibox-vault-child',
	apply: 'build',
	async load(id) {
		if (id !== fileURLToPath(new URL('./src/lib/server/vault/source.ts', import.meta.url))) return;
		const child = fileURLToPath(new URL('./src/lib/server/vault/child.ts', import.meta.url));
		const result = await Bun.build({ entrypoints: [child], target: 'bun' });
		const code = await result.outputs[0].text();
		return `export const childSource = () => Promise.resolve(${JSON.stringify(code)});`;
	}
};

export default defineConfig(({ command }) => ({
	// 어댑터는 dependencies를 밖에 둔다. 빌드할 때는 그것까지 합쳐 받는 쪽이 설치 없이 바로 실행하게 한다.
	ssr: command === 'build' ? { noExternal: Object.keys(pkg.dependencies) } : {},
	server: { host: '127.0.0.1', port: 30100, strictPort: true },
	plugins: [
		vaultChild,
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// 로컬 저장소 업로드와 백업 복원을 위해 요청 크기 기본값(512K)을 늘린다. BODY_SIZE_LIMIT이 있으면 그 값을 쓴다.
			adapter: adapter({
				serverOptions: { maxRequestBodySize: 512 * 1024 * 1024, idleTimeout: 120 },
				// DIBIBOX_COMPILE을 주면 Bun까지 담은 단일 실행 파일(dist/bin/dibibox)을 만든다.
				...(process.env.DIBIBOX_COMPILE && { out: 'dist/bin', buildOptions: { compile: { outfile: 'dibibox' }, sourcemap: 'none' } })
			}),
			// 출처 검사는 src/hooks.server.ts에서 직접 한다. OAuth 토큰 요청은 Origin 없이 폼 형식으로 온다.
			csrf: { trustedOrigins: ['*'] }
		})
	]
}));
