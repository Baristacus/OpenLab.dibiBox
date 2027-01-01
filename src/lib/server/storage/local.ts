import { createHash, randomBytes } from 'node:crypto';
import { existsSync, statfsSync } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir, newId, systemDb } from '../db/system.ts';
import { AppError } from '../errors.ts';
import { seal, unseal } from '../secrets.ts';

/*
 * 로컬 저장소. 파일은 data/_files/{버킷 ID}/{임의 ID}에 두고 이름(key)은 system.db에만 적는다.
 * 앱이 정한 이름이 파일 경로가 되지 않으므로 경로를 벗어날 수 없다. 계정 이름은 `_`로 시작할 수 없어 겹치지 않는다.
 */

/** S3 요청(/버킷/이름)을 관리 화면 주소와 같은 곳에서 받으므로, 화면 경로와 겹치는 이름은 쓰지 않는다. */
const RESERVED = new Set(['api', 'databases', 'docs', 'login', 'logout', 'oauth', 's3', 'security', 'setup', 'src', 'static', 'storage', 'vendor']);

/** 요청 주소의 첫 칸이 버킷 이름(S3)이나 계정 이름(공개 주소)일 수 있는가 */
export const couldBeStorage = (first: string) => /^[a-z0-9][a-z0-9.-]{0,62}$/.test(first) && !RESERVED.has(first);

export interface LocalBucket {
	id: string;
	account_id: string;
	name: string;
	max_size: number | null;
	max_objects: number | null;
	created_at: number;
	/** 1이면 서명 없이 파일을 받을 수 있다. */
	public: number;
}

export interface LocalObject {
	key: string;
	file: string;
	size: number;
	etag: string;
	headers: string;
	modified_at: number;
}

const folder = (bucketId: string) => join(dataDir(), '_files', bucketId);
export const filePath = (bucketId: string, file: string) => join(folder(bucketId), file);
const discard = (bucketId: string, file: string) => rm(filePath(bucketId, file), { force: true });

export const findBucket = (accountId: string, id: string) =>
	systemDb().query('SELECT * FROM local_buckets WHERE id = $id AND account_id = $accountId').get({ id, accountId }) as LocalBucket | null;

export const bucketById = (id: string) =>
	systemDb().query('SELECT * FROM local_buckets WHERE id = $id').get({ id }) as LocalBucket | null;

export const findByName = (accountId: string, name: string) =>
	systemDb().query('SELECT * FROM local_buckets WHERE account_id = $accountId AND name = $name').get({ accountId, name }) as LocalBucket | null;

/** 공개 주소(/계정명/버킷)의 버킷 */
export const findByPath = (account: string, name: string) =>
	systemDb()
		.query('SELECT b.* FROM local_buckets b JOIN accounts a ON a.id = b.account_id WHERE a.name = $account AND b.name = $name')
		.get({ account, name }) as LocalBucket | null;

function owned(accountId: string, id: string) {
	const bucket = findBucket(accountId, id);
	if (!bucket) throw new AppError(404, 'BUCKET_NOT_FOUND', '버킷이 없습니다.');
	return bucket;
}

export const names = (accountId: string) =>
	systemDb().query('SELECT id, name FROM local_buckets WHERE account_id = $accountId ORDER BY created_at, id').all({ accountId }) as { id: string; name: string }[];

const usage = (bucketId: string) =>
	systemDb().query('SELECT count(*) AS objects, coalesce(sum(size), 0) AS bytes FROM local_objects WHERE bucket_id = $bucketId').get({ bucketId }) as {
		objects: number;
		bytes: number;
	};

export function view(bucket: LocalBucket) {
	const keys = systemDb().query('SELECT id, name, write FROM local_keys WHERE bucket_id = $id ORDER BY created_at').all({ id: bucket.id }) as {
		id: string;
		name: string;
		write: number;
	}[];
	return {
		storage: 'local' as 'local' | 'garage',
		id: bucket.id,
		name: bucket.name,
		public: !!bucket.public,
		created: new Date(bucket.created_at).toISOString(),
		...usage(bucket.id),
		quotas: { maxSize: bucket.max_size, maxObjects: bucket.max_objects },
		keys: keys.map((k) => ({ id: k.id, name: k.name, managed: true, write: !!k.write, read: true }))
	};
}

export function listBuckets(accountId: string) {
	const rows = systemDb().query('SELECT * FROM local_buckets WHERE account_id = $accountId').all({ accountId }) as LocalBucket[];
	return rows.map(view);
}

export const getBucket = (accountId: string, id: string) => view(owned(accountId, id));

export function createBucket(accountId: string, name: string) {
	if (RESERVED.has(name)) throw new AppError(400, 'INVALID_REQUEST', `'${name}'은 dibiBox 버킷 이름으로 쓸 수 없습니다.`);
	if (findByName(accountId, name)) throw new AppError(400, 'INVALID_REQUEST', '같은 이름의 dibiBox 버킷이 있습니다.');
	const id = newId();
	systemDb()
		.query('INSERT INTO local_buckets (id, account_id, name, created_at) VALUES ($id, $accountId, $name, $now)')
		.run({ id, accountId, name, now: Date.now() });
	return id;
}

export function setQuotas(accountId: string, id: string, quotas: { maxSize: number | null; maxObjects: number | null }) {
	owned(accountId, id);
	systemDb()
		.query('UPDATE local_buckets SET max_size = $maxSize, max_objects = $maxObjects WHERE id = $id')
		.run({ id, ...quotas });
}

/** 공개 읽기. 올리기, 지우기, 목록은 켜도 키가 필요하다. */
export function setPublic(accountId: string, id: string, open: boolean) {
	owned(accountId, id);
	systemDb().query('UPDATE local_buckets SET public = $open WHERE id = $id').run({ id, open: open ? 1 : 0 });
}

export function createKey(accountId: string, bucketId: string, name: string, write: boolean) {
	owned(accountId, bucketId);
	const accessKeyId = `DBX${randomBytes(9).toString('hex').toUpperCase()}`;
	const secretAccessKey = randomBytes(30).toString('base64url');
	// 서명을 검증하려면 비밀키 원문이 필요해 해시 대신 암호화해 둔다.
	systemDb()
		.query('INSERT INTO local_keys (id, bucket_id, name, secret, write, created_at) VALUES ($accessKeyId, $bucketId, $name, $secret, $write, $now)')
		.run({ accessKeyId, bucketId, name, secret: seal(secretAccessKey), write: write ? 1 : 0, now: Date.now() });
	return { accessKeyId, secretAccessKey };
}

export function findKey(accessKeyId: string) {
	const found = systemDb().query('SELECT bucket_id, secret, write FROM local_keys WHERE id = $accessKeyId').get({ accessKeyId }) as
		| { bucket_id: string; secret: string; write: number }
		| null;
	return found && { bucketId: found.bucket_id, secret: unseal(found.secret), write: !!found.write };
}

/** 버킷 키의 비밀키. 부르기 전에 비밀번호 확인을 거쳐야 한다. */
export function revealSecret(accountId: string, bucketId: string, keyId: string) {
	owned(accountId, bucketId);
	const row = systemDb().query('SELECT secret FROM local_keys WHERE id = $keyId AND bucket_id = $bucketId').get({ keyId, bucketId }) as
		| { secret: string }
		| null;
	if (!row) throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없습니다.');
	return unseal(row.secret);
}

export function removeKey(accountId: string, bucketId: string, keyId: string) {
	owned(accountId, bucketId);
	const { changes } = systemDb().query('DELETE FROM local_keys WHERE id = $keyId AND bucket_id = $bucketId').run({ keyId, bucketId });
	return { deleted: changes > 0 };
}

export async function deleteBucket(accountId: string, id: string, confirm: string) {
	const bucket = owned(accountId, id);
	if (confirm !== bucket.name) throw new AppError(400, 'CONFIRM_MISMATCH', '버킷 이름이 달라 삭제하지 않았습니다.');
	if (usage(id).objects) throw new AppError(400, 'BUCKET_NOT_EMPTY', '비어 있는 버킷만 지울 수 있습니다.');
	systemDb().query('DELETE FROM local_buckets WHERE id = $id').run({ id });
	await rm(folder(id), { recursive: true, force: true });
}

// ── 파일 ──

export const getObject = (bucketId: string, key: string) =>
	systemDb().query('SELECT * FROM local_objects WHERE bucket_id = $bucketId AND key = $key').get({ bucketId, key }) as LocalObject | null;

/** 데이터 폴더가 있는 디스크의 남은 공간과 전체 크기 */
export function diskSpace() {
	const { bavail, blocks, bsize } = statfsSync(dataDir());
	return { free: bavail * bsize, total: blocks * bsize };
}

/** 파일 하나를 올릴 수 있는 크기. 나눠 올려도 합친 크기에 적용한다. */
export const maxUpload = () => (Number(process.env.DIBIBOX_MAX_UPLOAD_MB) || 50) * 1024 * 1024;
const tooLarge = () => new AppError(400, 'EntityTooLarge', `파일 하나는 ${maxUpload() / 1024 / 1024}MB까지 올릴 수 있습니다.`);

const quotaExceeded = () => new AppError(403, 'QuotaExceeded', '버킷의 용량 제한을 넘습니다.');

/** 이번에 더 쓸 수 있는 크기. 올리는 중인 조각도 디스크를 차지하므로 함께 센다. */
function room(bucket: LocalBucket, replacing: { key?: string; uploadId?: string; part?: number }) {
	if (bucket.max_size === null) return Infinity;
	const parts = systemDb()
		.query(
			`SELECT coalesce(sum(p.size), 0) AS bytes FROM local_parts p JOIN local_uploads u ON u.id = p.upload_id
			 WHERE u.bucket_id = $id AND NOT (u.id = $uploadId AND ($part = 0 OR p.number = $part))`
		)
		.get({ id: bucket.id, uploadId: replacing.uploadId ?? '', part: replacing.part ?? 0 }) as { bytes: number };
	const old = replacing.key === undefined ? 0 : (getObject(bucket.id, replacing.key)?.size ?? 0);
	return bucket.max_size - usage(bucket.id).bytes + old - parts.bytes;
}

export function checkObjectCount(bucket: LocalBucket, key: string) {
	if (bucket.max_objects !== null && !getObject(bucket.id, key) && usage(bucket.id).objects >= bucket.max_objects) throw quotaExceeded();
}

/** 본문을 새 파일에 쓴다. 실패하거나 제한을 넘으면 파일을 남기지 않는다. */
export async function writeFile(bucket: LocalBucket, body: AsyncIterable<Uint8Array>, replacing: Parameters<typeof room>[1]) {
	const file = newId();
	await mkdir(folder(bucket.id), { recursive: true, mode: 0o700 });
	const handle = await open(filePath(bucket.id, file), 'wx', 0o600);
	const md5 = createHash('md5');
	const limit = room(bucket, replacing);
	// 조각을 올릴 때는 같은 업로드의 다른 조각까지 더해서 본다.
	const { others } = systemDb()
		.query('SELECT coalesce(sum(size), 0) AS others FROM local_parts WHERE upload_id = $uploadId AND number != $part')
		.get({ uploadId: replacing.part ? (replacing.uploadId ?? '') : '', part: replacing.part ?? 0 }) as { others: number };
	const max = maxUpload() - others;
	let size = 0;
	try {
		for await (const chunk of body) {
			size += chunk.byteLength;
			if (size > max) throw tooLarge();
			if (size > limit) throw quotaExceeded();
			md5.update(chunk);
			for (let written = 0; written < chunk.byteLength; ) written += (await handle.write(chunk, written)).bytesWritten;
		}
		await handle.close();
	} catch (error) {
		await handle.close().catch(() => {});
		await discard(bucket.id, file);
		throw error;
	}
	return { file, size, md5: md5.digest() };
}

/*
 * 올리는 동안 전체 복구로 데이터 폴더가 바뀌면, 쓴 파일은 옛 폴더에 남는다. 그대로 목록에 넣으면
 * 열 수 없는 항목이 되므로, 목록에 넣기 직전(사이에 await 없이)에 파일이 있는지 본다.
 */
function assertWritten(bucketId: string, file: string) {
	if (!existsSync(filePath(bucketId, file)))
		throw new AppError(503, 'SlowDown', '서버의 데이터가 바뀌어 올린 파일을 저장하지 못했습니다. 다시 올려 주세요.');
}

/** 쓴 파일을 이름에 연결하고 이전 파일은 지운다. */
export async function putObject(bucket: LocalBucket, key: string, stored: { file: string; size: number; etag: string; headers: string }) {
	const db = systemDb();
	let old: LocalObject | null = null;
	try {
		db.transaction(() => {
			assertWritten(bucket.id, stored.file);
			checkObjectCount(bucket, key);
			// 동시에 올린 요청들이 함께 제한을 넘지 않게 다시 본다.
			if (stored.size > room(bucket, { key })) throw quotaExceeded();
			old = getObject(bucket.id, key);
			db.query(
				`INSERT OR REPLACE INTO local_objects (bucket_id, key, file, size, etag, headers, modified_at)
				 VALUES ($bucketId, $key, $file, $size, $etag, $headers, $now)`
			).run({ bucketId: bucket.id, key, ...stored, now: Date.now() });
		})();
	} catch (error) {
		await discard(bucket.id, stored.file);
		throw error;
	}
	if (old) await discard(bucket.id, (old as LocalObject).file);
}

export async function deleteObject(bucketId: string, key: string) {
	const found = getObject(bucketId, key);
	if (!found) return;
	systemDb().query('DELETE FROM local_objects WHERE bucket_id = $bucketId AND key = $key').run({ bucketId, key });
	await discard(bucketId, found.file);
}

/** S3 목록. 이름 순서대로 읽고, 구분자가 있으면 그 앞까지를 한 항목으로 묶는다. */
/** 관리 화면의 파일 목록 한 쪽. 이름 순서이며, 끝을 넘긴 쪽은 마지막 쪽이 된다. */
export function filePage(bucketId: string, page: number, size: number) {
	const db = systemDb();
	const { count } = db.query('SELECT count(*) AS count FROM local_objects WHERE bucket_id = $bucketId').get({ bucketId }) as { count: number };
	const pages = Math.max(1, Math.ceil(count / size));
	const current = Math.min(page, pages);
	const files = db
		.query('SELECT key, size, modified_at AS modified FROM local_objects WHERE bucket_id = $bucketId ORDER BY key LIMIT $size OFFSET $offset')
		.all({ bucketId, size, offset: (current - 1) * size }) as { key: string; size: number; modified: number }[];
	return { files, more: current < pages, page: current };
}

export function listObjects(bucketId: string, options: { prefix: string; delimiter: string; after: string; max: number }) {
	const { prefix, delimiter, after, max } = options;
	const last = '\u{10FFFF}';
	const query = systemDb().query(
		'SELECT * FROM local_objects WHERE bucket_id = $bucketId AND key > $after AND key >= $prefix AND key < $end ORDER BY key LIMIT 1000'
	);
	const objects: LocalObject[] = [];
	const prefixes: string[] = [];
	const group = (key: string) => {
		const at = delimiter ? key.indexOf(delimiter, prefix.length) : -1;
		return at < 0 ? '' : key.slice(0, at + delimiter.length);
	};
	// 앞 페이지가 묶음에서 끝났으면 그 묶음 전체를 건너뛴다.
	let cursor = after && delimiter && after.startsWith(prefix) && group(after) === after ? after + last : after;
	let next = '';
	read: for (;;) {
		const rows = query.all({ bucketId, after: cursor, prefix, end: prefix + last }) as LocalObject[];
		for (const row of rows) {
			const common = group(row.key);
			if (objects.length + prefixes.length >= max) {
				next = [objects.at(-1)?.key ?? '', prefixes.at(-1) ?? ''].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))[1];
				break read;
			}
			if (common) {
				prefixes.push(common);
				cursor = common + last;
				continue read;
			}
			objects.push(row);
			cursor = row.key;
		}
		if (rows.length < 1000) break;
	}
	return { objects, prefixes, next };
}

// ── 나눠 올리기 ──

export interface Upload {
	id: string;
	key: string;
	headers: string;
	created_at: number;
}
export interface Part {
	number: number;
	file: string;
	size: number;
	etag: string;
}

export const getUpload = (bucketId: string, id: string) =>
	systemDb().query('SELECT * FROM local_uploads WHERE id = $id AND bucket_id = $bucketId').get({ id, bucketId }) as Upload | null;

export const listUploads = (bucketId: string) =>
	systemDb().query('SELECT * FROM local_uploads WHERE bucket_id = $bucketId ORDER BY key, id').all({ bucketId }) as Upload[];

export const listParts = (uploadId: string) =>
	systemDb().query('SELECT number, file, size, etag FROM local_parts WHERE upload_id = $uploadId ORDER BY number').all({ uploadId }) as Part[];

export async function createUpload(bucketId: string, key: string, headers: string) {
	// 끝내지 않은 업로드가 디스크에 계속 남지 않게 7일이 지나면 지운다.
	for (const old of listUploads(bucketId)) if (old.created_at < Date.now() - 7 * 86400_000) await abortUpload(bucketId, old.id);
	const id = newId();
	systemDb()
		.query('INSERT INTO local_uploads (id, bucket_id, key, headers, created_at) VALUES ($id, $bucketId, $key, $headers, $now)')
		.run({ id, bucketId, key, headers, now: Date.now() });
	return id;
}

export async function putPart(bucket: LocalBucket, uploadId: string, part: Part) {
	const bucketId = bucket.id;
	const db = systemDb();
	const old = db.query('SELECT file FROM local_parts WHERE upload_id = $uploadId AND number = $number').get({ uploadId, number: part.number }) as {
		file: string;
	} | null;
	try {
		// 동시에 올린 조각들이 함께 제한을 넘지 않게 다시 본다.
		if (part.size > room(bucket, { uploadId, part: part.number })) throw quotaExceeded();
		const { others } = db
			.query('SELECT coalesce(sum(size), 0) AS others FROM local_parts WHERE upload_id = $uploadId AND number != $number')
			.get({ uploadId, number: part.number }) as { others: number };
		if (others + part.size > maxUpload()) throw tooLarge();
			assertWritten(bucketId, part.file);
		db.query('INSERT OR REPLACE INTO local_parts (upload_id, number, file, size, etag) VALUES ($uploadId, $number, $file, $size, $etag)').run({
			uploadId,
			...part
		});
	} catch (error) {
		// 제한을 넘었거나 그사이 업로드가 취소된 경우다.
		await discard(bucketId, part.file);
		throw error;
	}
	if (old) await discard(bucketId, old.file);
}

export async function abortUpload(bucketId: string, uploadId: string) {
	const parts = listParts(uploadId);
	systemDb().query('DELETE FROM local_uploads WHERE id = $uploadId AND bucket_id = $bucketId').run({ uploadId, bucketId });
	for (const part of parts) await discard(bucketId, part.file);
}

export async function completeUpload(bucket: LocalBucket, upload: Upload, parts: Part[]) {
	async function* joined() {
		for (const part of parts) yield* Bun.file(filePath(bucket.id, part.file)).stream();
	}
	const { file, size } = await writeFile(bucket, joined(), { key: upload.key, uploadId: upload.id });
	// S3의 나눠 올린 파일 ETag는 조각 MD5를 이은 값의 MD5에 조각 수를 붙인다.
	const digest = createHash('md5').update(Buffer.concat(parts.map((p) => Buffer.from(p.etag, 'hex')))).digest('hex');
	const etag = `${digest}-${parts.length}`;
	// 먼저 조각을 지워야 조각이 차지한 크기를 두 번 세지 않는다.
	await abortUpload(bucket.id, upload.id);
	await putObject(bucket, upload.key, { file, size, etag, headers: upload.headers });
	return etag;
}
