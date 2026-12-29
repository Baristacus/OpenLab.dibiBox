import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.ts';

/* AWS Signature Version 4 검증. 헤더 인증과 기한이 있는 주소(presigned URL)를 받는다. */

const ALGORITHM = 'AWS4-HMAC-SHA256';
const SKEW = 15 * 60_000;

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();

export const uriEncode = (text: string) =>
	encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const denied = (code: string, message: string) => new AppError(403, code, message);

/** `+`를 공백으로 바꾸지 않도록 직접 나눈다. */
export function parseQuery(search: string) {
	return search
		.replace(/^\?/, '')
		.split('&')
		.filter(Boolean)
		.map((pair): [string, string] => {
			const at = pair.indexOf('=');
			return at < 0 ? [decode(pair), ''] : [decode(pair.slice(0, at)), decode(pair.slice(at + 1))];
		});
}

export function decode(text: string) {
	try {
		return decodeURIComponent(text);
	} catch {
		throw new AppError(400, 'InvalidURI', '주소를 읽을 수 없습니다.');
	}
}

export const signed = (request: Request, url: URL) =>
	(request.headers.get('authorization')?.startsWith(ALGORITHM) ?? false) || url.searchParams.has('X-Amz-Algorithm');

export interface Signature {
	accessKeyId: string;
	/** 조각 서명을 이어서 검증할 때 쓴다. */
	signingKey: Buffer;
	signature: string;
	date: string;
	scope: string;
	payload: string;
}

export function verify(request: Request, url: URL, secretFor: (accessKeyId: string) => string | undefined, now = Date.now()): Signature {
	const query = parseQuery(url.search);
	const param = new Map(query);
	const presigned = param.has('X-Amz-Algorithm');
	let credential: string, signedHeaders: string, signature: string, date: string, payload: string;

	if (presigned) {
		if (param.get('X-Amz-Algorithm') !== ALGORITHM) throw denied('AccessDenied', '지원하지 않는 서명 방식입니다.');
		credential = param.get('X-Amz-Credential') ?? '';
		signedHeaders = param.get('X-Amz-SignedHeaders') ?? '';
		signature = param.get('X-Amz-Signature') ?? '';
		date = param.get('X-Amz-Date') ?? '';
		payload = param.get('X-Amz-Content-Sha256') ?? request.headers.get('x-amz-content-sha256') ?? 'UNSIGNED-PAYLOAD';
	} else {
		const fields = new Map(
			(request.headers.get('authorization') ?? '')
				.slice(ALGORITHM.length)
				.split(',')
				.map((field): [string, string] => {
					const [name, ...rest] = field.trim().split('=');
					return [name, rest.join('=')];
				})
		);
		credential = fields.get('Credential') ?? '';
		signedHeaders = fields.get('SignedHeaders') ?? '';
		signature = fields.get('Signature') ?? '';
		date = request.headers.get('x-amz-date') ?? '';
		payload = request.headers.get('x-amz-content-sha256') ?? '';
		if (!payload) throw new AppError(400, 'InvalidRequest', 'x-amz-content-sha256 헤더가 필요합니다.');
	}

	const [accessKeyId, day, region, service, terminator] = credential.split('/');
	const time = Date.parse(date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
	if (service !== 's3' || terminator !== 'aws4_request' || !Number.isFinite(time) || !date.startsWith(day ?? '-'))
		throw denied('AccessDenied', '서명 정보가 올바르지 않습니다.');

	if (presigned) {
		const expires = Number(param.get('X-Amz-Expires'));
		if (!Number.isInteger(expires) || expires < 1 || expires > 604800) throw denied('AccessDenied', '주소의 기한은 7일까지입니다.');
		if (now > time + expires * 1000) throw denied('AccessDenied', '기한이 지난 주소입니다.');
		if (time > now + SKEW) throw denied('RequestTimeTooSkewed', '컴퓨터 시계가 맞지 않습니다.');
	} else if (Math.abs(now - time) > SKEW) throw denied('RequestTimeTooSkewed', '컴퓨터 시계가 맞지 않습니다.');

	const names = signedHeaders.split(';');
	if (!names.includes('host')) throw denied('AccessDenied', 'host 헤더를 서명해야 합니다.');
	for (const [name] of request.headers)
		if (name.startsWith('x-amz-') && !names.includes(name) && !(presigned && name === 'x-amz-content-sha256'))
			throw denied('AccessDenied', `서명하지 않은 헤더가 있습니다: ${name}`);

	const secret = secretFor(accessKeyId);
	if (!secret) throw denied('InvalidAccessKeyId', '없는 키입니다.');

	const canonical = [
		request.method,
		url.pathname
			.split('/')
			.map((part) => uriEncode(decode(part)))
			.join('/'),
		query
			.filter(([name]) => !(presigned && name === 'X-Amz-Signature'))
			.map(([name, value]) => [uriEncode(name), uriEncode(value)])
			.sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
			.map((pair) => pair.join('='))
			.join('&'),
		...names.map((name) => `${name}:${(request.headers.get(name) ?? '').trim().replace(/ +/g, ' ')}`),
		'',
		signedHeaders,
		payload
	].join('\n');

	const scope = `${day}/${region}/s3/aws4_request`;
	const signingKey = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), 's3'), 'aws4_request');
	const expected = hmac(signingKey, [ALGORITHM, date, scope, sha256(canonical)].join('\n')).toString('hex');
	if (!equal(expected, signature)) throw denied('SignatureDoesNotMatch', '서명이 맞지 않습니다.');
	return { accessKeyId, signingKey, signature, date, scope, payload };
}

const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** aws-chunked 조각의 서명. 앞 조각의 서명을 이어받는다. */
export const chunkSignature = (auth: Signature, previous: string, hash: string) =>
	hmac(auth.signingKey, ['AWS4-HMAC-SHA256-PAYLOAD', auth.date, auth.scope, previous, sha256(''), hash].join('\n')).toString('hex');
