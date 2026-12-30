/* 배포용 압축파일을 만든다: dist/dibibox-<버전>.zip. 먼저 빌드한다(`bun run release`). */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json'));
const name = `dibibox-${pkg.version}`;
const dist = join(root, 'dist');
const out = join(dist, name);

const badge = read('docs/badges/version.svg');
if (!badge.includes(`>${pkg.version}<`)) throw new Error(`docs/badges/version.svg와 README의 버전 배지를 ${pkg.version}으로 고치세요.`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 소스맵, macOS가 만든 파일, 저장소 안에서만 돌아가는 테스트는 담지 않는다.
const wanted = (path: string) => !/\.map(\.gz|\.br)?$|\.test\.ts$/.test(path) && !basename(path).startsWith('.DS_Store');
for (const path of ['build', 'client', '.env.example', 'LICENSE', 'SKILL.md', 'INSTALL.md', 'docs'])
	cpSync(join(root, path), join(out, path), { recursive: true, filter: wanted });

// 패키지는 빌드에 합쳐져 있다. 설치할 것이 없도록 실행에 필요한 것만 남긴다.
const { name: id, version, type, license } = pkg;
writeFileSync(join(out, 'package.json'), JSON.stringify({ name: id, version, private: true, type, license, scripts: { start: pkg.scripts.start } }, null, '\t') + '\n');

const fontLicense = 'src/lib/assets/fonts/SUIT-LICENSE.txt';
cpSync(join(root, fontLicense), join(out, 'SUIT-LICENSE.txt'));
writeFileSync(join(out, 'README.md'), read('README.md').replaceAll(fontLicense, 'SUIT-LICENSE.txt'));

/* 빌드에 섞여 들어가는 라이브러리의 출처와 라이선스. */
const BUNDLED = [
	...Object.keys(pkg.dependencies),
	'@internationalized/date', '@lucide/svelte', '@scalar/api-reference', '@simplewebauthn/browser', '@sveltejs/adapter-bun',
	'@sveltejs/kit', 'bits-ui', 'cn', 'shadcn-svelte', 'svelte', 'tailwind-variants', 'tailwindcss', 'tw-animate-css'
];
// 명령줄 도구는 스타일 파일만 빌드에 들어가므로, 도구가 쓰는 라이브러리까지는 따라가지 않는다.
const ALONE = new Set(['shadcn-svelte', '@sveltejs/adapter-bun']);

function locate(dependency: string, from: string): string | undefined {
	for (let dir = from; ; dir = dirname(dir)) {
		const candidate = join(dir, 'node_modules', dependency);
		if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
		if (dir === dirname(dir)) return undefined;
	}
}

const found = new Map<string, string>();
function visit(dependency: string, from: string) {
	const dir = locate(dependency, from);
	if (!dir) return;
	const info = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
	const id = `${info.name}@${info.version}`;
	if (found.has(id)) return;
	const file = readdirSync(dir).find((entry) => /^(licen[cs]e|copying)/i.test(entry));
	const license = typeof info.license === 'string' ? info.license : '라이선스 파일 참고';
	found.set(id, `## ${id} (${license})\n\n${file ? readFileSync(join(dir, file), 'utf8').trim() : ''}`.trim());
	if (!ALONE.has(info.name)) for (const next of Object.keys(info.dependencies ?? {})) visit(next, dir);
}
for (const dependency of BUNDLED) {
	if (!locate(dependency, root)) throw new Error(`설치되어 있지 않습니다: ${dependency}`);
	visit(dependency, root);
}
writeFileSync(
	join(out, 'THIRD-PARTY-NOTICES.txt'),
	`빌드 결과물에 포함된 라이브러리입니다. 글꼴 SUIT는 SUIT-LICENSE.txt를 보세요.\n\n${[...found.keys()].sort().map((id) => found.get(id)).join('\n\n\n')}\n`
);

const archive = `${name}.zip`;
rmSync(join(dist, archive), { force: true });
// 윈도우에는 zip 명령이 없어 시스템 tar(bsdtar)로 만든다. PATH의 GNU tar는 zip을 만들지 못한다.
const command =
	process.platform === 'win32'
		? [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), '-a', '-cf', archive, name]
		: ['zip', '-qr', archive, name];
if (Bun.spawnSync(command, { cwd: dist, stderr: 'inherit' }).exitCode !== 0) throw new Error('압축하지 못했습니다.');
rmSync(out, { recursive: true, force: true });
const bytes = await Bun.file(join(dist, archive)).bytes();
console.log(`dist/${archive}  ${(bytes.length / 1024 / 1024).toFixed(1)}MB  라이브러리 ${found.size}개`);
console.log(`sha256 ${new Bun.CryptoHasher('sha256').update(bytes).digest('hex')}`);
