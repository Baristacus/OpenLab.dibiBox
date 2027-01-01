/*
 * 자식 프로세스의 코드. 개발 서버와 테스트에서는 여기서 child.ts를 하나로 묶고,
 * 배포 빌드에서는 vite.config.ts가 이 모듈을 묶은 결과로 바꿔 넣어 소스 없이 실행한다.
 */
import { fileURLToPath } from 'node:url';

let built: Promise<string> | undefined;
export const childSource = () => (built ??= bundle());

async function bundle() {
	const result = await Bun.build({
		entrypoints: [fileURLToPath(new URL('./child.ts', import.meta.url))],
		target: 'bun'
	});
	return result.outputs[0].text();
}
