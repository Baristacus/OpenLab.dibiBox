import { createHash } from 'node:crypto';
import { AppError } from '../errors.ts';
import { chunkSignature, type Signature } from './auth.ts';

/*
 * 요청 본문을 읽는다. 서명에 적힌 방식에 따라 내용의 해시나 조각 서명을 확인하고,
 * aws-chunked 포장은 벗긴다. 확인에 실패하면 끝에서 오류를 던지므로 받는 쪽은 저장한 것을 버려야 한다.
 */

const incomplete = () => new AppError(400, 'IncompleteBody', '본문이 중간에 끊겼거나 형식이 다릅니다.');

export async function* readBody(request: Request, auth: Signature): AsyncGenerator<Uint8Array> {
	const source = (request.body ?? new Response('').body!) as unknown as AsyncIterable<Uint8Array>;
	const streaming = auth.payload.startsWith('STREAMING-');
	const md5 = request.headers.get('content-md5');
	const digest = md5 ? createHash('md5') : null;
	const decoded = streaming ? unwrap(source, auth) : source;
	const hash = !streaming && auth.payload !== 'UNSIGNED-PAYLOAD' ? createHash('sha256') : null;
	let size = 0;
	for await (const chunk of decoded) {
		size += chunk.byteLength;
		hash?.update(chunk);
		digest?.update(chunk);
		yield chunk;
	}
	if (hash && hash.digest('hex') !== auth.payload) throw new AppError(400, 'XAmzContentSHA256Mismatch', '내용이 서명과 다릅니다.');
	if (digest && digest.digest('base64') !== md5) throw new AppError(400, 'BadDigest', '내용이 Content-MD5와 다릅니다.');
	const expected = request.headers.get(streaming ? 'x-amz-decoded-content-length' : 'content-length');
	if (expected !== null && Number(expected) !== size) throw incomplete();
}

async function* unwrap(source: AsyncIterable<Uint8Array>, auth: Signature) {
	const checked = auth.payload.startsWith('STREAMING-AWS4-HMAC-SHA256-PAYLOAD');
	const reader = source[Symbol.asyncIterator]();
	let buffer: Buffer = Buffer.alloc(0);
	const more = async () => {
		const { done, value } = await reader.next();
		if (done) throw incomplete();
		buffer = buffer.length ? Buffer.concat([buffer, value]) : Buffer.from(value);
	};
	const line = async () => {
		let at: number;
		while ((at = buffer.indexOf('\r\n')) < 0) {
			if (buffer.length > 4096) throw incomplete();
			await more();
		}
		const text = buffer.subarray(0, at).toString();
		buffer = buffer.subarray(at + 2);
		return text;
	};
	let previous = auth.signature;
	for (;;) {
		const header = /^([0-9a-fA-F]{1,12})(?:;chunk-signature=([0-9a-f]{64}))?$/.exec(await line());
		if (!header) throw incomplete();
		const size = parseInt(header[1], 16);
		const hash = createHash('sha256');
		for (let left = size; left > 0; ) {
			if (!buffer.length) await more();
			const piece = buffer.subarray(0, left);
			buffer = buffer.subarray(piece.length);
			left -= piece.length;
			hash.update(piece);
			yield piece as Uint8Array;
		}
		if (checked) {
			previous = chunkSignature(auth, previous, hash.digest('hex'));
			if (header[2] !== previous) throw new AppError(403, 'SignatureDoesNotMatch', '조각 서명이 맞지 않습니다.');
		}
		if (size === 0) break;
		if ((await line()) !== '') throw incomplete();
	}
	// 뒤에 붙는 검사값(trailer)은 읽고 넘긴다.
	while ((await line()) !== '');
}
