/** 계정, 데이터베이스, 버킷 이름 규칙. 화면의 실시간 검사와 서버가 함께 쓴다. */

// 계정 이름은 주소의 첫 칸(공개 파일 주소)에도 쓰므로 화면 경로와 겹치지 않아야 한다.
export const RESERVED_NAMES = new Set(['api', 'admin', 'backups', 'databases', 'docs', 'guide', 'icons', 'login', 'logout', 'oauth', 's3', 'security', 'settings', 'setup', 'storage', 'system', 'vendor']);
// 소문자만 받는다: 대소문자를 구분하지 않는 파일 시스템에서 두 데이터베이스가 같은 파일이 되는 것을 막는다.
export const NAME = /^[a-z0-9]([a-z0-9-]{0,37}[a-z0-9])?$/;
export const BUCKET_NAME = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export type NameKind = 'account' | 'database' | 'bucket' | 'login';

/**
 * 입력 중인 이름의 문제를 알려 준다. 문제가 없으면 빈 문자열이다.
 * 더 입력하면 괜찮아지는 문제(짧음, 끝의 하이픈, 예약어)는 입력을 마쳤을 때(done)만 알린다.
 * 버킷의 예약어와 중복 이름은 만들 때 서버가 확인한다.
 */
export function nameError(kind: NameKind, name: string, done: boolean) {
	if (!name) return '';
	// 암호 DB의 아이디는 대소문자를 구분하지 않고 이메일도 쓴다. 규칙은 vault.ts의 checkLogin과 같다.
	if (kind === 'login') {
		if (/\s/.test(name)) return '공백은 쓸 수 없습니다.';
		if (!/^[A-Za-z0-9_.@+-]*$/.test(name)) return '영문, 숫자, _ - . @ + 만 쓸 수 있습니다.';
		return done && name.length < 4 ? '4자 이상이어야 합니다.' : '';
	}
	const bucket = kind === 'bucket';
	if (/[A-Z]/.test(name)) return '대문자는 쓸 수 없습니다.';
	if (/\s/.test(name)) return '공백은 쓸 수 없습니다.';
	if (!(bucket ? /^[a-z0-9.-]*$/ : /^[a-z0-9-]*$/).test(name))
		return `영문 소문자, 숫자, 하이픈(-)${bucket ? ', 점(.)' : ''}만 쓸 수 있습니다.`;
	if (/^[.-]/.test(name)) return '글자나 숫자로 시작해야 합니다.';
	const max = bucket ? 63 : 39;
	if (name.length > max) return `${max}자까지 쓸 수 있습니다.`;
	if (!done) return '';
	if (/[.-]$/.test(name)) return '글자나 숫자로 끝나야 합니다.';
	if (bucket && name.length < 3) return '3자 이상이어야 합니다.';
	if (!bucket && RESERVED_NAMES.has(name)) return `'${name}'은(는) 예약어라 쓸 수 없습니다.`;
	return '';
}
