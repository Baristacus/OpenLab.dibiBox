import { NAME, RESERVED_NAMES } from '../../names.ts';
import { AppError } from '../errors.ts';

export function assertName(name: string, what: '계정 이름' | '데이터베이스 이름') {
	if (!NAME.test(name))
		throw new AppError(400, 'INVALID_NAME', `${what}은 영문 소문자, 숫자, 하이픈(-)으로 39자까지 씁니다. 하이픈으로 시작하거나 끝낼 수 없습니다.`);
	if (RESERVED_NAMES.has(name))
		throw new AppError(400, 'RESERVED_NAME', `'${name}'은(는) 예약어라 ${what}으로 쓸 수 없습니다.`);
}
