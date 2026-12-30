import { AppError } from '../errors.ts';

// 계정 이름은 주소의 첫 칸(공개 파일 주소)에도 쓰므로 화면 경로와 겹치지 않아야 한다.
const RESERVED = new Set(['api', 'admin', 'backups', 'databases', 'docs', 'guide', 'icons', 'login', 'logout', 'oauth', 's3', 'security', 'settings', 'setup', 'storage', 'system', 'vendor']);
// 소문자만 받는다: 대소문자를 구분하지 않는 파일 시스템에서 두 데이터베이스가 같은 파일이 되는 것을 막는다.
const NAME = /^[a-z0-9]([a-z0-9-]{0,37}[a-z0-9])?$/;

export function assertName(name: string, what: '계정 이름' | '데이터베이스 이름') {
	if (!NAME.test(name))
		throw new AppError(400, 'INVALID_NAME', `${what}은 영문 소문자, 숫자, 하이픈(-)으로 39자까지 씁니다. 하이픈으로 시작하거나 끝낼 수 없습니다.`);
	if (RESERVED.has(name))
		throw new AppError(400, 'RESERVED_NAME', `'${name}'은(는) 예약어라 ${what}으로 쓸 수 없습니다.`);
}
