import { BUCKET_NAME } from '../../names.ts';
import { systemDb } from '../db/system.ts';
import { AppError } from '../errors.ts';
import { seal, unseal } from '../secrets.ts';
import { garage, type BucketInfo, type Permissions } from './garage.ts';
import * as local from './local.ts';

export interface Connection {
	s3_endpoint: string;
	region: string;
	admin_url: string;
	created_at: number;
}

/** dibiBox가 만든 키의 이름표. 이 이름이 아닌 키는 Garage에서 지우지 않는다. */
const PREFIX = 'dibibox:';

/**
 * 화면에서 Garage 버킷의 파일을 다룰 때 쓰는 키의 이름. 연결마다 하나를 만들어 두고 연결을 끊으면 지운다.
 * PREFIX로 시작하지 않아, 버킷이나 키를 지울 때 함께 지워지지 않는다.
 */
export const FILE_KEY_NAME = 'dibibox-files';

interface FileKey {
	accessKeyId: string;
	secretAccessKey: string;
}

const invalid = (message: string) => new AppError(400, 'INVALID_REQUEST', message);

function address(value: string, label: string) {
	const url = URL.parse(value.trim());
	if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.search || url.hash)
		throw invalid(`${label}는 http:// 또는 https://로 시작하는 주소입니다.`);
	return url.href.replace(/\/+$/, '');
}

const row = (accountId: string) =>
	systemDb().query('SELECT * FROM storage_connections WHERE account_id = $accountId').get({ accountId }) as
		| (Connection & { admin_token: string; file_key: string | null })
		| null;

const fileKeyOf = (accountId: string): FileKey | null => {
	const sealed = row(accountId)?.file_key;
	return sealed ? (JSON.parse(unseal(sealed)) as FileKey) : null;
};

/** 파일 관리용 키를 Garage에서 지운다. 접속하지 못하면 남는다. */
async function dropFileKey(accountId: string) {
	const key = fileKeyOf(accountId);
	if (key) await client(accountId, 3000).deleteKey(key.accessKeyId).catch(() => {});
}

/** 이 버킷을 읽고 쓸 수 있는 파일 관리용 키를 돌려준다. 없으면 만들고 권한을 준다. */
export async function fileKey(accountId: string, bucketId: string): Promise<FileKey> {
	const api = client(accountId);
	const info = await api.bucket(bucketId);
	const stored = fileKeyOf(accountId);
	if (stored) {
		const granted = info.keys.find((k) => k.accessKeyId === stored.accessKeyId)?.permissions;
		if (granted?.read && granted.write) return stored;
		try {
			await api.allow(bucketId, stored.accessKeyId, { read: true, write: true, owner: false });
			return stored;
		} catch (error) {
			// Garage에서 키를 지웠으면 새로 만든다. 접속 문제면 그대로 알린다.
			if (!(error instanceof AppError) || error.code !== 'STORAGE_ERROR') throw error;
		}
	}
	const created = await api.createKey(FILE_KEY_NAME);
	const key = { accessKeyId: created.accessKeyId, secretAccessKey: created.secretAccessKey ?? '' };
	await api.allow(bucketId, key.accessKeyId, { read: true, write: true, owner: false });
	systemDb()
		.query('UPDATE storage_connections SET file_key = $key WHERE account_id = $accountId')
		.run({ accountId, key: seal(JSON.stringify(key)) });
	return key;
}

/** 화면에 보여 줄 연결 정보. 관리 토큰은 내보내지 않는다. */
export function getConnection(accountId: string): Connection | null {
	const found = row(accountId);
	if (!found) return null;
	const { s3_endpoint, region, admin_url, created_at } = found;
	return { s3_endpoint, region, admin_url, created_at };
}

function client(accountId: string, timeout?: number) {
	const found = row(accountId);
	if (!found) throw new AppError(404, 'STORAGE_NOT_CONNECTED', '연결한 저장소가 없습니다.');
	return garage(found.admin_url, unseal(found.admin_token), timeout);
}

export async function connect(accountId: string, input: { s3Endpoint: string; region: string; adminUrl: string; adminToken: string }) {
	const s3Endpoint = address(input.s3Endpoint, 'S3 주소');
	const adminUrl = address(input.adminUrl, '관리 API 주소');
	const token = input.adminToken.trim();
	const region = input.region.trim() || 'garage';
	if (!token) throw invalid('관리 토큰을 입력하세요.');
	// 저장하기 전에 실제로 접속되는지 확인한다.
	const buckets = await garage(adminUrl, token).listBuckets();
	if (!Array.isArray(buckets)) throw new AppError(502, 'STORAGE_ERROR', 'Garage v2 관리 API가 아닙니다.');
	// 다른 Garage로 바꾸면 앞의 파일 관리용 키는 지우고 잊는다.
	const previous = row(accountId);
	const sameServer = previous?.admin_url === adminUrl;
	if (previous && !sameServer) await dropFileKey(accountId);
	systemDb()
		.query(
			`INSERT OR REPLACE INTO storage_connections (account_id, s3_endpoint, region, admin_url, admin_token, created_at, file_key)
			 VALUES ($accountId, $s3Endpoint, $region, $adminUrl, $token, $now, $fileKey)`
		)
		.run({ accountId, s3Endpoint, region, adminUrl, token: seal(token), now: Date.now(), fileKey: sameServer ? previous!.file_key : null });
}

/** dibiBox의 연결 정보와 파일 관리용 키를 지운다. Garage의 버킷과 다른 키는 그대로 둔다. */
export async function disconnect(accountId: string) {
	if (row(accountId)) await dropFileKey(accountId);
	systemDb().query('DELETE FROM storage_connections WHERE account_id = $accountId').run({ accountId });
}

const bucketName = (bucket: { id: string; globalAliases: string[] }) => bucket.globalAliases[0] ?? bucket.id.slice(0, 16);

/*
 * 화면 주소(/storage/이름)에는 이름을 쓴다. Garage에 같은 이름의 버킷이 이미 있거나 이름이 없는 버킷은
 * 구분할 수 없으므로 ID를 쓴다.
 */
const refOf = (bucket: { id: string; name: string; storage: 'local' | 'garage' }, taken: Set<string>, named = true) =>
	bucket.storage === 'garage' && (!named || taken.has(bucket.name)) ? bucket.id : bucket.name;

/** 화면 주소의 이름이나 ID를 버킷 ID로 바꾼다. */
export async function resolveBucket(accountId: string, ref: string) {
	const own = local.findByName(accountId, ref) ?? local.findBucket(accountId, ref);
	if (own) return own.id;
	if (!row(accountId)) throw new AppError(404, 'BUCKET_NOT_FOUND', '버킷이 없습니다.');
	const found = (await client(accountId).listBuckets()).find((b) => b.id === ref || b.globalAliases[0] === ref);
	if (!found) throw new AppError(404, 'BUCKET_NOT_FOUND', '버킷이 없습니다.');
	return found.id;
}

/** 사이드바에 쓴다. dibiBox 버킷은 만든 순서, 그 아래 Garage 버킷은 이름 순서다. Garage가 느려도 화면이 기다리지 않게 짧게 끊는다. */
export async function bucketNames(accountId: string) {
	const own = local.names(accountId).map((b) => ({ ...b, ref: b.name, local: true }));
	const taken = new Set(own.map((b) => b.name));
	let remote: typeof own = [];
	if (row(accountId)) {
		try {
			remote = (await client(accountId, 2000).listBuckets()).map((b) => {
				const bucket = { id: b.id, name: bucketName(b), storage: 'garage' as const };
				return { id: b.id, name: bucket.name, ref: refOf(bucket, taken, !!b.globalAliases[0]), local: false };
			});
		} catch {
			// 접속하지 못해도 로컬 버킷은 보여 준다.
		}
	}
	return [...own, ...remote.sort((a, b) => a.name.localeCompare(b.name))];
}

function view(info: BucketInfo, hidden?: string) {
	const allowed = info.keys.filter((k) => k.accessKeyId !== hidden && (k.permissions.read || k.permissions.write || k.permissions.owner));
	return {
		storage: 'garage' as 'local' | 'garage',
		id: info.id,
		name: bucketName(info),
		public: false,
		created: info.created,
		bytes: info.bytes,
		objects: info.objects,
		quotas: { maxSize: info.quotas.maxSize ?? null, maxObjects: info.quotas.maxObjects ?? null },
		keys: allowed.map((k) => ({
			id: k.accessKeyId,
			name: k.name.startsWith(PREFIX) ? k.name.slice(PREFIX.length) : k.name,
			managed: k.name.startsWith(PREFIX),
			write: !!k.permissions.write,
			read: !!k.permissions.read
		}))
	};
}
export type Bucket = ReturnType<typeof view>;

const byName = (a: Bucket, b: Bucket) => a.name.localeCompare(b.name);

/** 로컬과 Garage의 버킷. Garage에 접속하지 못하면 로컬만 담고 이유를 함께 돌려준다. */
export async function listBuckets(accountId: string) {
	const buckets: Bucket[] = local.listBuckets(accountId);
	const taken = new Set(buckets.map((b) => b.name));
	let problem = '';
	if (row(accountId)) {
		try {
			const api = client(accountId);
			const list = await api.listBuckets();
			const hidden = fileKeyOf(accountId)?.accessKeyId;
			buckets.push(...(await Promise.all(list.map(async (b) => view(await api.bucket(b.id), hidden)))));
		} catch (error) {
			if (!(error instanceof AppError)) throw error;
			problem = error.message;
		}
	}
	return { buckets: buckets.sort(byName).map((b) => ({ ...b, ref: refOf(b, taken, b.name !== b.id.slice(0, 16)) })), problem };
}

export const getBucket = async (accountId: string, id: string): Promise<Bucket> =>
	local.findBucket(accountId, id) ? local.getBucket(accountId, id) : view(await client(accountId).bucket(id), fileKeyOf(accountId)?.accessKeyId);

/** 새 버킷의 용량 제한. 쓰기 키 하나로 디스크를 모두 채우지 못하게 한다. */
export const DEFAULT_MAX_SIZE = 1024 ** 3;

/** maxSize가 0이거나 null이면 제한이 없다. */
export async function createBucket(accountId: string, name: string, target: 'local' | 'garage' = 'local', maxSize: number | null = DEFAULT_MAX_SIZE) {
	if (!BUCKET_NAME.test(name))
		throw invalid('버킷 이름은 영문 소문자, 숫자, 하이픈, 점으로 3~63자이며 글자나 숫자로 시작하고 끝납니다.');
	const quotas = { maxSize: maxSize === 0 ? null : maxSize, maxObjects: null };
	checkQuotas(quotas);
	// 화면 주소가 이름이므로 두 저장소를 통틀어 같은 이름을 만들지 않는다.
	if ((await bucketNames(accountId)).some((b) => b.name === name)) throw invalid('같은 이름의 버킷이 있습니다.');
	if (target === 'local') {
		const id = local.createBucket(accountId, name);
		local.setQuotas(accountId, id, quotas);
		return id;
	}
	const api = client(accountId);
	const { id } = await api.createBucket(name);
	if (quotas.maxSize) {
		try {
			await api.setQuotas(id, quotas);
		} catch (error) {
			// 제한 없는 버킷이 남지 않게 되돌린다.
			await api.deleteBucket(id).catch(() => {});
			throw error;
		}
	}
	return id;
}

function checkQuotas(quotas: BucketInfo['quotas']) {
	for (const value of Object.values(quotas))
		if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) throw invalid('용량 제한은 0 이상의 수로 입력합니다. 0이나 빈 값은 제한 없음입니다.');
}

export async function setQuotas(accountId: string, id: string, quotas: BucketInfo['quotas']) {
	checkQuotas(quotas);
	if (local.findBucket(accountId, id)) return local.setQuotas(accountId, id, quotas);
	await client(accountId).setQuotas(id, quotas);
}

export function setPublic(accountId: string, id: string, open: boolean) {
	if (!local.findBucket(accountId, id)) throw invalid('공개 읽기는 dibiBox 버킷에서만 켤 수 있습니다.');
	local.setPublic(accountId, id, open);
}

/** 키를 만들어 이 버킷의 권한을 준다. 비밀키는 여기서 한 번만 돌려준다. */
export async function createKey(accountId: string, bucketId: string, label: string, write: boolean) {
	const name = label.trim();
	if (!name || name.length > 60) throw invalid('키 이름은 1~60자입니다.');
	if (local.findBucket(accountId, bucketId)) return local.createKey(accountId, bucketId, name, write);
	const api = client(accountId);
	await api.bucket(bucketId);
	const key = await api.createKey(PREFIX + name);
	try {
		await api.allow(bucketId, key.accessKeyId, { read: true, write, owner: false });
	} catch (error) {
		await api.deleteKey(key.accessKeyId).catch(() => {});
		throw error;
	}
	return { accessKeyId: key.accessKeyId, secretAccessKey: key.secretAccessKey ?? '' };
}

const ALL: Permissions = { read: true, write: true, owner: true };

/** dibiBox가 만든 키이고 다른 버킷에서 쓰지 않으면 지운다. */
async function dropIfUnused(api: ReturnType<typeof garage>, keyId: string) {
	const key = await api.key(keyId);
	if (!key.name.startsWith(PREFIX) || key.buckets.length) return false;
	await api.deleteKey(keyId);
	return true;
}

export async function removeKey(accountId: string, bucketId: string, keyId: string) {
	if (local.findBucket(accountId, bucketId)) return local.removeKey(accountId, bucketId, keyId);
	const api = client(accountId);
	await api.deny(bucketId, keyId, ALL);
	return { deleted: await dropIfUnused(api, keyId) };
}

/** 비어 있는 버킷만 지운다. */
export async function deleteBucket(accountId: string, id: string, confirm: string) {
	if (local.findBucket(accountId, id)) return local.deleteBucket(accountId, id, confirm);
	const api = client(accountId);
	const info = await api.bucket(id);
	if (confirm !== bucketName(info)) throw new AppError(400, 'CONFIRM_MISMATCH', '버킷 이름이 달라 삭제하지 않았습니다.');
	await api.deleteBucket(id);
	// 버킷은 이미 지웠으므로, 키 정리에 실패해도 삭제는 성공으로 본다.
	for (const key of info.keys) await dropIfUnused(api, key.accessKeyId).catch(() => {});
}
