import { AppError } from '../errors.ts';
import * as local from '../storage/local.ts';
import { decode, parseQuery, signed, uriEncode, verify, type Signature } from './auth.ts';
import { readBody } from './body.ts';

/*
 * 로컬 저장소의 S3 API(경로 방식 /버킷/이름). 관리 화면과 같은 주소에서 받되, S3 서명이 있는 요청만 처리한다.
 * 공개 버킷의 파일 받기만 서명 없이 받는다. 쿠키를 쓰지 않고 서명만 믿으므로 CORS는 모든 출처에 열어 브라우저에서 바로 올리고 받게 한다.
 */

const cors = {
	'access-control-allow-origin': '*',
	'access-control-expose-headers': 'etag, content-length, content-range, x-amz-request-id'
};

const escape = (text: string) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
const unescape = (text: string) =>
	text.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-fA-F]+);/g, (_, e: string) =>
		e[0] === '#'
			? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
			: { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[e]!
	);
const tag = (name: string, value: string | number) => `<${name}>${escape(String(value))}</${name}>`;
const xml = (root: string, body: string, status = 200) =>
	new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${body}</${root}>`, {
		status,
		headers: { 'content-type': 'application/xml', ...cors }
	});
const empty = (status = 200, headers: Record<string, string> = {}) => new Response(null, { status, headers: { ...cors, ...headers } });
const failure = (status: number, code: string, message: string, head: boolean) =>
	head
		? empty(status)
		: new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<Error>${tag('Code', code)}${tag('Message', message)}</Error>`, {
				status,
				headers: { 'content-type': 'application/xml', ...cors }
			});

const noSuchKey = () => new AppError(404, 'NoSuchKey', '파일이 없습니다.');
const notImplemented = () => new AppError(501, 'NotImplemented', '지원하지 않는 요청입니다.');

const KEPT = ['content-type', 'content-disposition', 'content-encoding', 'content-language', 'cache-control', 'expires'];

/** 파일과 함께 저장했다가 그대로 돌려줄 헤더 */
function keptHeaders(request: Request) {
	const headers: Record<string, string> = {};
	for (const [name, value] of request.headers) if (KEPT.includes(name) || name.startsWith('x-amz-meta-')) headers[name] = value;
	if (headers['content-encoding']) {
		const rest = headers['content-encoding'].split(',').filter((v) => v.trim() !== 'aws-chunked');
		if (rest.length) headers['content-encoding'] = rest.join(',');
		else delete headers['content-encoding'];
	}
	return JSON.stringify(headers);
}

function download(request: Request, bucket: local.LocalBucket, object: local.LocalObject, param: Map<string, string>) {
	const headers = new Headers({
		'content-type': 'application/octet-stream',
		...(JSON.parse(object.headers) as Record<string, string>),
		...cors,
		etag: `"${object.etag}"`,
		'last-modified': new Date(object.modified_at).toUTCString(),
		'accept-ranges': 'bytes',
		// 올린 파일이 dibiBox 주소에서 실행되면 로그인한 화면을 건드릴 수 있어 격리한다.
		'content-security-policy': 'sandbox',
		'x-content-type-options': 'nosniff'
	});
	for (const name of KEPT) {
		const override = param.get(`response-${name}`);
		if (override) headers.set(name, override);
	}
	if (request.headers.get('if-none-match') === `"${object.etag}"`) return new Response(null, { status: 304, headers });
	const match = request.headers.get('if-match');
	if (match && match !== `"${object.etag}"`) throw new AppError(412, 'PreconditionFailed', 'ETag가 다릅니다.');

	let start = 0;
	let end = object.size;
	const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
	if (range && (range[1] || range[2])) {
		start = range[1] ? Number(range[1]) : Math.max(object.size - Number(range[2]), 0);
		end = range[1] && range[2] ? Math.min(Number(range[2]) + 1, object.size) : object.size;
		if (start >= end) throw new AppError(416, 'InvalidRange', '범위가 파일을 벗어납니다.');
		headers.set('content-range', `bytes ${start}-${end - 1}/${object.size}`);
	}
	headers.set('content-length', String(end - start));
	const status = headers.has('content-range') ? 206 : 200;
	if (request.method === 'HEAD') return new Response(null, { status, headers });
	const file = Bun.file(local.filePath(bucket.id, object.file));
	return new Response(status === 206 ? file.slice(start, end) : file, { status, headers });
}

function list(bucket: local.LocalBucket, param: Map<string, string>) {
	const v2 = param.get('list-type') === '2';
	const prefix = param.get('prefix') ?? '';
	const delimiter = param.get('delimiter') ?? '';
	const max = Math.min(Math.max(Math.trunc(Number(param.get('max-keys') ?? 1000)) || 0, 0), 1000);
	const token = param.get('continuation-token');
	const after = v2
		? token
			? Buffer.from(token, 'base64url').toString()
			: (param.get('start-after') ?? '')
		: (param.get('marker') ?? '');
	const { objects, prefixes, next } = max ? local.listObjects(bucket.id, { prefix, delimiter, after, max }) : { objects: [], prefixes: [], next: '' };
	const encoding = param.get('encoding-type') === 'url';
	const name = (value: string) => (encoding ? uriEncode(value).replaceAll('%2F', '/') : value);
	return xml(
		'ListBucketResult',
		tag('Name', bucket.name) +
			tag('Prefix', name(prefix)) +
			(delimiter ? tag('Delimiter', name(delimiter)) : '') +
			(encoding ? tag('EncodingType', 'url') : '') +
			tag('MaxKeys', max) +
			tag('IsTruncated', String(!!next)) +
			(v2
				? tag('KeyCount', objects.length + prefixes.length) +
					(token ? tag('ContinuationToken', token) : '') +
					(next ? tag('NextContinuationToken', Buffer.from(next).toString('base64url')) : '')
				: tag('Marker', name(after)) + (next ? tag('NextMarker', name(next)) : '')) +
			objects
				.map(
					(o) =>
						`<Contents>${tag('Key', name(o.key))}${tag('LastModified', new Date(o.modified_at).toISOString())}${tag('ETag', `"${o.etag}"`)}${tag('Size', o.size)}${tag('StorageClass', 'STANDARD')}</Contents>`
				)
				.join('') +
			prefixes.map((p) => `<CommonPrefixes>${tag('Prefix', name(p))}</CommonPrefixes>`).join('')
	);
}

/** 목록이나 삭제 요청처럼 작은 XML 본문 */
async function text(request: Request, auth: Signature) {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of readBody(request, auth)) {
		if ((size += chunk.byteLength) > 2 * 1024 * 1024) throw new AppError(400, 'MaxMessageLengthExceeded', '요청이 너무 큽니다.');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString();
}

/*
 * XML 조각 꺼내기. 정규식의 `<a>([\s\S]*?)</a>`는 닫지 않은 태그가 많으면 길이의 제곱만큼 걸려
 * 서버 전체가 멈추므로, 닫는 태그로 나눠 한 번씩만 읽는다.
 */
export const blocks = (body: string, name: string) =>
	body
		.split(`</${name}>`)
		.slice(0, -1)
		.flatMap((part) => {
			const at = part.lastIndexOf(`<${name}>`);
			return at < 0 ? [] : [part.slice(at + name.length + 2)];
		});
const field = (body: string, name: string) => unescape(blocks(body, name)[0] ?? '');

async function bucketRequest(request: Request, auth: Signature, bucket: local.LocalBucket, param: Map<string, string>, write: () => void) {
	if (request.method === 'HEAD') return empty(200, { 'x-amz-bucket-region': auth.scope.split('/')[1] });
	if (request.method === 'GET') {
		if (param.has('location')) return xml('LocationConstraint', '');
		if (param.has('versioning')) return xml('VersioningConfiguration', '');
		if (param.has('object-lock')) throw new AppError(404, 'ObjectLockConfigurationNotFoundError', '객체 잠금을 쓰지 않습니다.');
		if (param.has('uploads'))
			return xml(
				'ListMultipartUploadsResult',
				tag('Bucket', bucket.name) +
					tag('IsTruncated', 'false') +
					local
						.listUploads(bucket.id)
						.filter((u) => u.key.startsWith(param.get('prefix') ?? ''))
						.map((u) => `<Upload>${tag('Key', u.key)}${tag('UploadId', u.id)}${tag('Initiated', new Date(u.created_at).toISOString())}</Upload>`)
						.join('')
			);
		for (const name of ['acl', 'policy', 'cors', 'lifecycle', 'tagging', 'encryption', 'website', 'versions'])
			if (param.has(name)) throw notImplemented();
		return list(bucket, param);
	}
	// 버킷은 관리 화면에서 만들고 지운다. 도구가 올리기 전에 만들기를 시도하는 경우가 있어 이미 있다고 답한다.
	if (request.method === 'PUT' && !param.size) throw new AppError(409, 'BucketAlreadyOwnedByYou', '이미 있는 버킷입니다.');
	if (request.method === 'POST' && param.has('delete')) {
		write();
		const body = await text(request, auth);
		const keys = blocks(body, 'Object').slice(0, 1000).map((object) => field(object, 'Key'));
		for (const key of keys) await local.deleteObject(bucket.id, key);
		return xml('DeleteResult', field(body, 'Quiet') === 'true' ? '' : keys.map((key) => `<Deleted>${tag('Key', key)}</Deleted>`).join(''));
	}
	throw notImplemented();
}

/** 파일 요청에서 받는 질의. 모르는 것(acl, tagging 등)을 보통의 올리기로 처리하면 파일을 덮어쓰게 되므로 거절한다. */
const OBJECT_PARAMS = /^(uploadId|uploads|partNumber|part-number-marker|max-parts|x-id|response-.+|X-Amz-.+)$/;

async function objectRequest(request: Request, auth: Signature, bucket: local.LocalBucket, key: string, param: Map<string, string>, write: () => void) {
	for (const name of param.keys()) if (!OBJECT_PARAMS.test(name)) throw notImplemented();
	if (Buffer.byteLength(key) > 1024) throw new AppError(400, 'KeyTooLongError', '이름이 너무 깁니다.');
	const uploadId = param.get('uploadId');
	const upload = () => {
		const found = local.getUpload(bucket.id, uploadId!);
		if (!found || found.key !== key) throw new AppError(404, 'NoSuchUpload', '업로드가 없습니다.');
		return found;
	};

	if (request.method === 'GET' || request.method === 'HEAD') {
		if (uploadId !== undefined) {
			upload();
			return xml(
				'ListPartsResult',
				tag('Bucket', bucket.name) +
					tag('Key', key) +
					tag('UploadId', uploadId) +
					tag('IsTruncated', 'false') +
					local
						.listParts(uploadId)
						.map((p) => `<Part>${tag('PartNumber', p.number)}${tag('ETag', `"${p.etag}"`)}${tag('Size', p.size)}</Part>`)
						.join('')
			);
		}
		const object = local.getObject(bucket.id, key);
		if (!object) throw noSuchKey();
		return download(request, bucket, object, param);
	}

	write();
	if (request.method === 'DELETE') {
		if (uploadId !== undefined) {
			upload();
			await local.abortUpload(bucket.id, uploadId);
		} else await local.deleteObject(bucket.id, key);
		return empty(204);
	}

	if (request.method === 'POST' && param.has('uploads')) {
		local.checkObjectCount(bucket, key);
		const id = await local.createUpload(bucket.id, key, keptHeaders(request));
		return xml('InitiateMultipartUploadResult', tag('Bucket', bucket.name) + tag('Key', key) + tag('UploadId', id));
	}

	if (request.method === 'POST' && uploadId !== undefined) {
		const found = upload();
		const requested = blocks(await text(request, auth), 'Part').map((part) => ({
			number: Number(field(part, 'PartNumber')),
			etag: field(part, 'ETag').replaceAll('"', '')
		}));
		const stored = new Map(local.listParts(uploadId).map((p) => [p.number, p]));
		const parts = requested.map(({ number, etag }, i) => {
			const part = stored.get(number);
			if (!part || part.etag !== etag) throw new AppError(400, 'InvalidPart', '올리지 않았거나 내용이 다른 조각이 있습니다.');
			if (i && number <= requested[i - 1].number) throw new AppError(400, 'InvalidPartOrder', '조각 번호가 순서대로가 아닙니다.');
			return part;
		});
		if (!parts.length) throw new AppError(400, 'MalformedXML', '조각 목록이 없습니다.');
		const etag = await local.completeUpload(bucket, found, parts);
		return xml('CompleteMultipartUploadResult', tag('Bucket', bucket.name) + tag('Key', key) + tag('ETag', `"${etag}"`));
	}

	if (request.method !== 'PUT') throw notImplemented();
	const source = request.headers.get('x-amz-copy-source');

	if (uploadId !== undefined) {
		if (source) throw notImplemented();
		upload();
		const number = Number(param.get('partNumber'));
		if (!Number.isInteger(number) || number < 1 || number > 10000) throw new AppError(400, 'InvalidArgument', '조각 번호는 1~10000입니다.');
		const written = await local.writeFile(bucket, readBody(request, auth), { uploadId, part: number });
		const etag = written.md5.toString('hex');
		await local.putPart(bucket, uploadId, { number, file: written.file, size: written.size, etag });
		return empty(200, { etag: `"${etag}"` });
	}

	local.checkObjectCount(bucket, key);
	if (source) {
		// 같은 버킷 안의 복사만 받는다. 키의 권한이 버킷 하나에만 있다.
		const [from, ...rest] = decode(source.split('?')[0]).replace(/^\//, '').split('/');
		const original = from === bucket.name ? local.getObject(bucket.id, rest.join('/')) : null;
		if (!original) throw noSuchKey();
		const written = await local.writeFile(bucket, Bun.file(local.filePath(bucket.id, original.file)).stream() as unknown as AsyncIterable<Uint8Array>, { key });
		const headers = request.headers.get('x-amz-metadata-directive') === 'REPLACE' ? keptHeaders(request) : original.headers;
		await local.putObject(bucket, key, { file: written.file, size: written.size, etag: original.etag, headers });
		return xml('CopyObjectResult', tag('ETag', `"${original.etag}"`) + tag('LastModified', new Date().toISOString()));
	}
	if (request.headers.get('if-none-match') === '*' && local.getObject(bucket.id, key))
		throw new AppError(412, 'PreconditionFailed', '이미 있는 파일입니다.');
	const written = await local.writeFile(bucket, readBody(request, auth), { key });
	const etag = written.md5.toString('hex');
	await local.putObject(bucket, key, { file: written.file, size: written.size, etag, headers: keptHeaders(request) });
	return empty(200, { etag: `"${etag}"` });
}

/**
 * 공개 버킷의 파일을 서명 없이 /계정명/버킷/이름으로 받는다. 해당하지 않으면 null을 돌려줘, 비공개 버킷이 있는지 드러나지 않게 한다.
 * 주소의 질의는 보지 않는다. 받는 쪽이 파일 형식 같은 응답 헤더를 바꿀 수 없다.
 */
function anonymous(request: Request, account: string, [name = '', ...rest]: string[]) {
	if (request.method !== 'GET' && request.method !== 'HEAD') return null;
	const bucket = local.findByPath(decode(account), decode(name));
	const key = rest.map(decode).join('/');
	const object = bucket?.public && key ? local.getObject(bucket.id, key) : null;
	if (!bucket || !object) return null;
	const response = download(request, bucket, object, new Map());
	// 올릴 때 정한 값이 없으면 한 시간 동안 다시 묻지 않는다.
	if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'public, max-age=3600');
	return response;
}

/** S3 요청도 공개 파일 요청도 아니면 null을 돌려준다. */
export async function handleS3(request: Request, url: URL): Promise<Response | null> {
	const [, first = '', ...rest] = url.pathname.split('/');
	// 브라우저의 사전 요청에는 서명이 없다. 버킷이 있는지 드러나지 않게 이름 모양만 본다.
	if (request.method === 'OPTIONS') {
		if (!request.headers.has('access-control-request-method') || !rest.length || !local.couldBeStorage(first)) return null;
		return empty(204, {
			'access-control-allow-methods': 'GET, HEAD, PUT, POST, DELETE',
			'access-control-allow-headers': request.headers.get('access-control-request-headers') ?? '*',
			'access-control-max-age': '3600'
		});
	}
	try {
		if (!signed(request, url)) return anonymous(request, first, rest);

		let key: local.LocalBucket | null = null;
		let canWrite = false;
		const auth = verify(request, url, (accessKeyId) => {
			const found = local.findKey(accessKeyId);
			if (!found) return undefined;
			canWrite = found.write;
			key = local.bucketById(found.bucketId);
			return found.secret;
		});
		const own = key as local.LocalBucket | null;
		if (!own) throw new AppError(403, 'InvalidAccessKeyId', '없는 키입니다.');
		const param = new Map(parseQuery(url.search));
		const name = decode(first);
		if (!name) {
			if (request.method !== 'GET') throw notImplemented();
			return xml(
				'ListAllMyBucketsResult',
				`<Owner>${tag('ID', 'dibibox')}</Owner><Buckets><Bucket>${tag('Name', own.name)}${tag('CreationDate', new Date(own.created_at).toISOString())}</Bucket></Buckets>`
			);
		}
		if (name !== own.name) {
			// 버킷 이름은 계정마다 따로라, 키의 계정 안에서만 찾는다.
			if (!local.findByName(own.account_id, name)) throw new AppError(404, 'NoSuchBucket', '버킷이 없습니다.');
			throw new AppError(403, 'AccessDenied', '이 키로는 쓸 수 없는 버킷입니다.');
		}
		const write = () => {
			if (!canWrite) throw new AppError(403, 'AccessDenied', '읽기 전용 키입니다.');
		};
		const objectKey = rest.map(decode).join('/');
		return objectKey
			? await objectRequest(request, auth, own, objectKey, param, write)
			: await bucketRequest(request, auth, own, param, write);
	} catch (error) {
		const head = request.method === 'HEAD';
		if (error instanceof AppError) return failure(error.status, error.code, error.message, head);
		console.error(error);
		return failure(500, 'InternalError', '서버 오류입니다.', head);
	}
}
