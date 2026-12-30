import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSystemDb, MIGRATIONS, systemDb } from '../db/system.ts';
import * as storage from '../storage/index.ts';
import { listFiles, openFile, removeFile, uploadFile } from '../storage/files.ts';
import * as local from '../storage/local.ts';
import { quotaInput } from '../storage/quota.ts';
import { chunkSignature, verify, type Signature } from './auth.ts';
import { refuseBody } from '../limit.ts';
import { blocks, handleS3 } from './http.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-s3-'));
const previous = process.env.DIBIBOX_DATA_DIR;
const server = Bun.serve({
	port: 0,
	hostname: '127.0.0.1',
	fetch: async (request) => (await handleS3(request, new URL(request.url))) ?? new Response('app', { status: 404 })
});
const origin = `http://127.0.0.1:${server.port}`;
let bucketId = '';
let rw: { accessKeyId: string; secretAccessKey: string };
let ro: typeof rw;

const client = (key = rw, bucket = 'photos') => new Bun.S3Client({ ...key, bucket, endpoint: origin, region: 'dibibox' });
const files = () => readdirSync(join(dir, '_files', bucketId));

beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts VALUES ('1', 'tester', 'x', 0)");
	bucketId = await storage.createBucket('1', 'photos');
	rw = await storage.createKey('1', bucketId, 'app', true);
	ro = await storage.createKey('1', bucketId, 'reader', false);
});
afterAll(async () => {
	await server.stop(true);
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

/** 조각 서명 업로드를 직접 만든다. AWS SDK가 큰 본문에 쓰는 방식이다. */
function chunked(path: string, content: string, { tamper = false, truncate = false } = {}) {
	const date = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
	const scope = `${date.slice(0, 8)}/us-east-1/s3/aws4_request`;
	const headers: Record<string, string> = {
		host: `127.0.0.1:${server.port}`,
		'x-amz-content-sha256': 'STREAMING-AWS4-HMAC-SHA256-PAYLOAD',
		'x-amz-date': date,
		'x-amz-decoded-content-length': String(Buffer.byteLength(content))
	};
	const names = Object.keys(headers).sort();
	const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();
	const sha = (data: string) => createHash('sha256').update(data).digest('hex');
	const signingKey = hmac(hmac(hmac(hmac(`AWS4${rw.secretAccessKey}`, date.slice(0, 8)), 'us-east-1'), 's3'), 'aws4_request');
	const canonical = ['PUT', path, '', ...names.map((n) => `${n}:${headers[n]}`), '', names.join(';'), headers['x-amz-content-sha256']].join('\n');
	const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n')).toString('hex');
	const auth = { signingKey, date, scope } as Signature;
	const first = chunkSignature(auth, signature, sha(content));
	const last = chunkSignature(auth, first, sha(''));
	const sent = tamper ? content.replace(/^./, '!') : content;
	let body = `${Buffer.byteLength(content).toString(16)};chunk-signature=${first}\r\n${sent}\r\n`;
	if (!truncate) body += `0;chunk-signature=${last}\r\n\r\n`;
	headers.authorization = `AWS4-HMAC-SHA256 Credential=${rw.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
	return fetch(origin + path, { method: 'PUT', headers, body });
}

describe('local storage S3 API', () => {
	test('writes, reads, lists and deletes with a real client', async () => {
		const s3 = client();
		await s3.write('a/hello world+1.txt', '안녕', { type: 'text/plain' });
		await s3.write('a/b/deep.txt', 'deep');
		await s3.write('top.txt', '0123456789');
		expect(await s3.file('a/hello world+1.txt').text()).toBe('안녕');
		expect(await s3.file('top.txt').slice(2, 5).text()).toBe('234');
		expect(await s3.stat('top.txt')).toMatchObject({ size: 10, etag: `"${createHash('md5').update('0123456789').digest('hex')}"` });
		const grouped = await s3.list({ delimiter: '/' });
		expect(grouped.contents?.map((o) => o.key)).toEqual(['top.txt']);
		expect(grouped.commonPrefixes?.map((p) => p.prefix)).toEqual(['a/']);

		// 한 개씩 넘겨도 빠지거나 겹치지 않는다.
		const seen: string[] = [];
		let token: string | undefined;
		do {
			const page = await s3.list({ prefix: 'a/', delimiter: '/', maxKeys: 1, continuationToken: token });
			seen.push(...(page.contents?.map((o) => o.key) ?? []), ...(page.commonPrefixes?.map((p) => p.prefix) ?? []));
			token = page.nextContinuationToken;
		} while (token);
		expect(seen).toEqual(['a/b/', 'a/hello world+1.txt']);

		await s3.delete('top.txt');
		expect(await s3.exists('top.txt')).toBe(false);
		expect(files()).toHaveLength(2);
	});

	test('multipart upload', async () => {
		const part = 5 * 1024 * 1024;
		const writer = client().file('big.bin').writer({ partSize: part });
		const data = Buffer.alloc(part * 2 + 10, 7);
		writer.write(data);
		await writer.end();
		expect(Buffer.from(await client().file('big.bin').arrayBuffer()).equals(data)).toBe(true);
		expect((await client().stat('big.bin')).etag).toEndWith('-3"');
		expect(files()).toHaveLength(3);
		expect(systemDb().query('SELECT * FROM local_uploads').all()).toHaveLength(0);
	});

	test('presigned URLs work until they expire or change', async () => {
		const url = client().presign('via-url.html', { method: 'PUT', expiresIn: 60 });
		expect((await fetch(url, { method: 'PUT', body: '<script>1</script>' })).status).toBe(200);
		const got = await fetch(client().presign('via-url.html', { expiresIn: 60 }));
		expect(await got.text()).toBe('<script>1</script>');
		// 올린 파일이 dibiBox 주소에서 실행되지 않는다.
		expect(got.headers.get('content-security-policy')).toBe('sandbox');
		expect((await fetch(url.replace('via-url', 'other'), { method: 'PUT', body: 'x' })).status).toBe(403);
		const read = new Request(client().presign('via-url.html', { expiresIn: 60 }));
		expect(() => verify(read, new URL(read.url), () => rw.secretAccessKey, Date.now() + 120_000)).toThrow('기한');
	});

	test('rejects wrong secrets, read-only writes and other buckets', async () => {
		await expect(client({ ...rw, secretAccessKey: 'wrong' }).write('x', 'x')).rejects.toMatchObject({ code: 'SignatureDoesNotMatch' });
		await expect(client(ro).write('x', 'x')).rejects.toMatchObject({ code: 'AccessDenied' });
		await expect(client(ro).delete('big.bin')).rejects.toMatchObject({ code: 'AccessDenied' });
		expect(await client(ro).file('a/b/deep.txt').text()).toBe('deep');
		await storage.createBucket('1', 'secret-bucket');
		await expect(client(rw, 'secret-bucket').write('x', 'x')).rejects.toMatchObject({ code: 'AccessDenied' });
		// 서명이 없으면 S3 요청으로 다루지 않는다.
		expect(await (await fetch(`${origin}/photos/big.bin`)).text()).toBe('app');
		// 모르는 하위 요청은 파일을 덮어쓰지 않는다.
		expect((await fetch(client().presign('a/b/deep.txt', { method: 'PUT' }) + '&acl=', { method: 'PUT', body: 'x' })).status).toBe(403);
	});

	test('chunked uploads are verified and leave nothing behind when wrong', async () => {
		expect((await chunked('/photos/chunk.txt', 'chunked body')).status).toBe(200);
		expect(await client().file('chunk.txt').text()).toBe('chunked body');
		const before = files().length;
		expect((await chunked('/photos/bad.txt', 'chunked body', { tamper: true })).status).toBe(403);
		expect((await chunked('/photos/cut.txt', 'chunked body', { truncate: true })).status).toBe(400);
		expect(await client().exists('bad.txt')).toBe(false);
		expect(files()).toHaveLength(before);
	});

	test('quotas stop uploads and only empty buckets are removed', async () => {
		const id = await storage.createBucket('1', 'small');
		const key = await storage.createKey('1', id, 'app', true);
		const s3 = client(key, 'small');
		await storage.setQuotas('1', id, { maxSize: 10, maxObjects: 2 });
		await s3.write('a', '12345678');
		await expect(s3.write('b', '123')).rejects.toMatchObject({ code: 'QuotaExceeded' });
		// 같은 이름을 바꿀 때는 이전 크기를 빼고 센다.
		await s3.write('a', '1234567890');
		await s3.write('a', '1');
		await s3.write('b', '2');
		await expect(s3.write('c', '3')).rejects.toMatchObject({ code: 'QuotaExceeded' });
		expect(await storage.getBucket('1', id)).toMatchObject({ storage: 'local', objects: 2, bytes: 2 });
		await expect(storage.deleteBucket('1', id, 'small')).rejects.toMatchObject({ code: 'BUCKET_NOT_EMPTY' });
		await s3.delete('a');
		await s3.delete('b');
		await storage.deleteBucket('1', id, 'small');
		await expect(s3.write('a', '1')).rejects.toMatchObject({ code: 'InvalidAccessKeyId' });
	});

	test('public buckets serve files without a signature, and nothing else', async () => {
		const id = await storage.createBucket('1', 'site');
		const key = await storage.createKey('1', id, 'app', true);
		const s3 = client(key, 'site');
		await s3.write('img/한글 1.png', 'png', { type: 'image/png' });
		const url = `${origin}/tester/site/img/${encodeURIComponent('한글 1.png')}`;
		expect(await (await fetch(url)).text()).toBe('app');
		storage.setPublic('1', id, true);
		const got = await fetch(url + '?response-content-type=text/html');
		expect(await got.text()).toBe('png');
		expect(got.headers.get('content-type')).toBe('image/png');
		expect(got.headers.get('cache-control')).toBe('public, max-age=3600');
		expect(got.headers.get('content-security-policy')).toBe('sandbox');
		expect((await fetch(url, { method: 'HEAD' })).status).toBe(200);
		expect((await fetch(url, { headers: { 'if-none-match': got.headers.get('etag')! } })).status).toBe(304);
		// 목록, 없는 파일, 쓰기는 열리지 않는다.
		// 계정명이 없거나 다른 주소로는 받지 못한다.
		for (const path of ['/site/img/x', '/other/site/img/x', '/tester', '/tester/site', '/tester/site/', '/tester/site?list-type=2', '/tester/site/none.png'])
			expect(await (await fetch(origin + path)).text()).toBe('app');
		for (const method of ['PUT', 'POST', 'DELETE']) expect((await fetch(url, { method, body: 'x' })).status).toBe(404);
		expect(await s3.file('img/한글 1.png').text()).toBe('png');
		storage.setPublic('1', id, false);
		expect(await (await fetch(url)).text()).toBe('app');
		expect(() => storage.setPublic('2', id, true)).toThrow();
	});

	test('does not stall on broken XML or reveal which buckets exist', async () => {
		const started = performance.now();
		expect(blocks('<Object>'.repeat(300_000), 'Object')).toEqual([]);
		expect(blocks('<Object>'.repeat(100_000) + '</Object>'.repeat(100_000), 'Object').length).toBeLessThan(2);
		expect(performance.now() - started).toBeLessThan(1000);
		expect(blocks('<D><Object><Key>a</Key></Object><Object><Key>b</Key></Object></D>', 'Object')).toEqual(['<Key>a</Key>', '<Key>b</Key>']);
		const preflight = async (path: string) =>
			(await fetch(origin + path, { method: 'OPTIONS', headers: { 'access-control-request-method': 'GET' } })).status;
		expect(await preflight('/photos/x')).toBe(204);
		expect(await preflight('/no-such-bucket/x')).toBe(204);
		expect(await preflight('/api/x')).toBe(404);
	});

	test('limits request bodies for callers who are not signed in', () => {
		const request = (headers: Record<string, string>) => new Request('http://x/', { method: 'POST', headers });
		const status = (headers: Record<string, string>, path: string, signedIn = false) => refuseBody(request(headers), path, signedIn)?.status;
		expect(status({ 'content-length': '70000' }, '/login')).toBe(413);
		expect(status({ 'content-length': '60000' }, '/oauth/token')).toBeUndefined();
		expect(status({ 'content-length': String(17 * 1024 * 1024) }, '/api/a/b/query')).toBe(413);
		expect(status({ 'content-length': String(1024 * 1024) }, '/api/a/b/batch')).toBeUndefined();
		expect(status({ 'transfer-encoding': 'chunked' }, '/api/a/b/query')).toBe(411);
		expect(status({ 'content-length': String(400 * 1024 * 1024) }, '/databases/main', true)).toBeUndefined();
	});

	test('new buckets are limited to 1GB unless 0 or empty is given', async () => {
		const size = async (id: string) => (await storage.getBucket('1', id)).quotas.maxSize;
		expect(await size(await storage.createBucket('1', 'by-default'))).toBe(1024 ** 3);
		expect(await size(await storage.createBucket('1', 'no-limit-0', 'local', 0))).toBeNull();
		expect(await size(await storage.createBucket('1', 'no-limit-empty', 'local', null))).toBeNull();
		await expect(storage.createBucket('1', 'negative', 'local', -1)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		await expect(storage.createBucket('1', 'not-a-number', 'local', NaN)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		expect(['', ' ', '0', '2', 'abc'].map((v) => quotaInput(v, 10))).toEqual([null, null, null, 20, NaN]);
	});

	test('bucket names belong to an account and cannot collide with app routes', async () => {
		await expect(storage.createBucket('1', 'databases')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		await expect(storage.createBucket('1', 'photos')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		systemDb().run("INSERT INTO accounts VALUES ('2', 'other', 'x', 0)");
		// 다른 계정은 같은 이름을 쓸 수 있고, 키는 자기 계정의 버킷만 본다.
		const theirs = await storage.createBucket('2', 'photos');
		const key = await storage.createKey('2', theirs, 'app', true);
		await client(key, 'photos').write('mine.txt', 'theirs');
		expect(await client().exists('mine.txt')).toBe(false);
		await expect(client(key, 'secret-bucket').write('x', 'x')).rejects.toMatchObject({ code: 'NoSuchBucket' });
		storage.setPublic('2', theirs, true);
		expect(await (await fetch(`${origin}/other/photos/mine.txt`)).text()).toBe('theirs');
		expect(await (await fetch(`${origin}/tester/photos/mine.txt`)).text()).toBe('app');
		await expect(storage.getBucket('2', bucketId)).rejects.toMatchObject({ code: 'STORAGE_NOT_CONNECTED' });
		await expect(storage.removeKey('2', bucketId, rw.accessKeyId)).rejects.toMatchObject({ code: 'STORAGE_NOT_CONNECTED' });
	});
});

test('widening bucket names keeps existing buckets, keys and files', () => {
	const db = new Database(':memory:', { strict: true });
	db.run('PRAGMA foreign_keys = OFF');
	const apply = (step: (typeof MIGRATIONS)[number]) => (typeof step === 'string' ? db.run(step) : step(db));
	const widening = MIGRATIONS.findIndex((step) => typeof step === 'string' && step.includes('local_buckets_new'));
	MIGRATIONS.slice(0, widening).forEach(apply);
	db.run("INSERT INTO accounts VALUES ('1', 'a', 'x', 0), ('2', 'b', 'x', 0)");
	db.run("INSERT INTO local_buckets VALUES ('k', '1', 'photos', 10, NULL, 5, 1)");
	db.run("INSERT INTO local_keys VALUES ('key', 'k', 'app', 's', 1, 0)");
	db.run("INSERT INTO local_objects VALUES ('k', 'a.txt', 'f', 1, 'e', '{}', 0)");
	apply(MIGRATIONS[widening]);
	db.run('PRAGMA foreign_keys = ON');
	expect(db.query('SELECT * FROM local_buckets').get()).toMatchObject({ id: 'k', name: 'photos', max_size: 10, created_at: 5, public: 1 });
	expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
	db.run("INSERT INTO local_buckets (id, account_id, name, created_at) VALUES ('m', '2', 'photos', 0)");
	// 딸린 행은 여전히 버킷과 함께 지워진다.
	db.run("DELETE FROM local_buckets WHERE id = 'k'");
	expect(db.query('SELECT * FROM local_keys').all()).toEqual([]);
	expect(db.query('SELECT * FROM local_objects').all()).toEqual([]);
});

test('one file is limited to the upload size, and files can be handled from the admin screen', async () => {
	process.env.DIBIBOX_MAX_UPLOAD_MB = '1';
	try {
		const id = await storage.createBucket('1', 'limited');
		const big = new File([new Uint8Array(1024 ** 2 + 1)], 'big.bin');
		await expect(uploadFile('1', id, '', big)).rejects.toMatchObject({ code: 'EntityTooLarge' });
		// 조각 하나하나는 작아도 합치면 넘는 경우
		const bucket = local.findByName('1', 'limited')!;
		const uploadId = await local.createUpload(id, 'joined.bin', '{}');
		const part = async (number: number) => {
			const written = await local.writeFile(bucket, (async function* () { yield new Uint8Array(600 * 1024); })(), { uploadId, part: number });
			await local.putPart(bucket, uploadId, { number, file: written.file, size: written.size, etag: written.md5.toString('hex') });
		};
		await part(1);
		await expect(part(2)).rejects.toMatchObject({ code: 'EntityTooLarge' });
		await part(1);

		// 풀어 쓴 한글은 합치고, 화면에서 쓰는 저장 이름에는 ..이 들어가지 않는다.
		const key = await uploadFile('1', id, ' 사진//2026/'.trim(), new File(['<b>x</b>'], '표지.html'.normalize('NFD'), { type: 'text/html' }));
		expect(key).toBe('사진/2026/표지.html');
		await expect(uploadFile('1', id, '../x', new File(['x'], 'a.txt'))).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		expect((await listFiles('1', id)).files.map((f) => f.key)).toEqual([key]);
		expect(await new Response((await openFile('1', id, key)).body).text()).toBe('<b>x</b>');
		await expect(listFiles('2', id)).rejects.toMatchObject({ code: 'BUCKET_NOT_FOUND' });
		await removeFile('1', id, key);
		expect((await listFiles('1', id)).files).toEqual([]);
	} finally {
		delete process.env.DIBIBOX_MAX_UPLOAD_MB;
	}
});

test('the sidebar lists dibiBox buckets in the order they were made', async () => {
	for (const name of ['zulu', 'alpha']) {
		await storage.createBucket('1', name);
		await Bun.sleep(2);
	}
	const names = (await storage.bucketNames('1')).map((b) => b.name);
	expect(names.indexOf('zulu')).toBeLessThan(names.indexOf('alpha'));
});

test('the admin file list is paged by name', async () => {
	const id = await storage.createBucket('1', 'paged');
	for (let i = 0; i < 26; i++) await uploadFile('1', id, '', new File(['x'], `${String(i).padStart(2, '0')}.txt`));
	const first = await listFiles('1', id);
	expect([first.files.length, first.more, first.page]).toEqual([25, true, 1]);
	const last = await listFiles('1', id, 9);
	expect([last.files.map((f) => f.key), last.more, last.page]).toEqual([['25.txt'], false, 2]);
});

test('photos uploaded to a public bucket lose their location but keep everything else', async () => {
	// IFD0에 카메라 이름과 GPS 목록이 있는 최소한의 JPEG
	const tiff = Buffer.alloc(120);
	tiff.write('II', 0);
	tiff.writeUInt16LE(42, 2);
	tiff.writeUInt32LE(8, 4);
	const entry = (at: number, tag: number, type: number, count: number, value: number) => {
		tiff.writeUInt16LE(tag, at);
		tiff.writeUInt16LE(type, at + 2);
		tiff.writeUInt32LE(count, at + 4);
		tiff.writeUInt32LE(value, at + 8);
	};
	tiff.writeUInt16LE(2, 8);
	entry(10, 0x0110, 2, 6, 90);
	entry(22, 0x8825, 4, 1, 40);
	tiff.writeUInt16LE(1, 40);
	entry(42, 0x0002, 5, 3, 60);
	tiff.fill(7, 60, 84);
	tiff.write('CAMERA', 90);
	const exif = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
	const xmp = Buffer.from('<x exif:GPSLatitude="37,30N" dc:title="keep"><exif:GPSLongitude>127,0E</exif:GPSLongitude></x>');
	const app1 = (body: Buffer) => Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
	const photo = Buffer.concat([Buffer.from([0xff, 0xd8]), app1(exif), app1(xmp), Buffer.from([0xff, 0xd9])]);

	const id = await storage.createBucket('1', 'photo-album');
	const stored = async (name: string) => {
		await uploadFile('1', id, '', new File([photo], name, { type: 'image/jpeg' }));
		return Buffer.from(await new Response((await openFile('1', id, name)).body).arrayBuffer());
	};
	// 비공개 버킷에는 원본 그대로 둔다.
	expect((await stored('private.jpg')).equals(photo)).toBe(true);
	storage.setPublic('1', id, true);
	const clean = await stored('public.jpg');
	expect(clean.length).toBe(photo.length);
	const start = photo.indexOf('II');
	expect([...clean.subarray(start + 40, start + 84)].every((byte) => byte === 0)).toBe(true);
	expect(clean.toString('latin1')).not.toMatch(/GPS|37,30N|127,0E/);
	expect(clean.toString('latin1')).toContain('CAMERA');
	expect(clean.toString('latin1')).toContain('dc:title="keep"');
	// 망가진 EXIF는 그냥 지나간다.
	const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 0xff, 0xff, 0xff, 0xff]);
	await uploadFile('1', id, '', new File([broken], 'broken.jpg'));
});
