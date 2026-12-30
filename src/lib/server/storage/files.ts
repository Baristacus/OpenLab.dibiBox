import { AppError } from '../errors.ts';
import { createKey, fileKey, getBucket, getConnection, removeKey } from './index.ts';
import * as local from './local.ts';
import { mediaType, removeLocation } from './photo.ts';

/* 관리 화면에서 파일을 올리고 지우는 기능. dibiBox 버킷은 직접 다루고, Garage 버킷은 S3 주소로 접속한다. */

/** 화면 한 쪽에 보이는 파일 수 */
export const PAGE_SIZE = 25;

const within = <T>(work: Promise<T>, ms = 15_000) =>
	Promise.race([
		work,
		new Promise<never>((_, reject) => setTimeout(() => reject(new Error('응답이 없습니다. S3 주소를 확인하세요.')), ms).unref())
	]);

const reason = (error: unknown) => {
	const { code, message } = error as { code?: string; message?: string };
	return [code, message].filter(Boolean).join(': ').slice(0, 300);
};

/** S3 요청의 실패는 화면에 보여 줄 수 있는 오류로 바꾼다. */
async function remote<T>(work: Promise<T>, ms?: number) {
	try {
		return await within(work, ms);
	} catch (error) {
		if ((error as { code?: string }).code === 'NoSuchKey') throw new AppError(404, 'NoSuchKey', '파일이 없습니다.');
		throw new AppError(502, 'STORAGE_ERROR', `Garage S3: ${reason(error)}`);
	}
}

/** dibiBox 버킷이면 그 버킷을, Garage 버킷이면 S3 클라이언트를 돌려준다. */
async function open(accountId: string, bucketId: string) {
	const own = local.findBucket(accountId, bucketId);
	if (own) return { own, s3: null };
	const connection = getConnection(accountId);
	if (!connection) throw new AppError(404, 'BUCKET_NOT_FOUND', '버킷이 없습니다.');
	const bucket = await getBucket(accountId, bucketId);
	// S3 주소로는 전역 이름이 있는 버킷만 접속한다.
	if (bucket.name === bucket.id.slice(0, 16)) throw new AppError(400, 'INVALID_REQUEST', '이름(전역 별칭)이 없는 버킷의 파일은 다룰 수 없습니다.');
	const key = await fileKey(accountId, bucketId);
	const s3 = new Bun.S3Client({ ...key, endpoint: connection.s3_endpoint, region: connection.region, bucket: bucket.name });
	return { own: null, s3 };
}

/** page(1부터)의 파일. 끝을 넘긴 쪽을 달라고 하면 마지막 쪽을 주고 page에 그 번호를 담는다. */
export async function listFiles(accountId: string, bucketId: string, page = 1) {
	const { own, s3 } = await open(accountId, bucketId);
	if (own) return local.filePage(bucketId, page, PAGE_SIZE);
	// S3는 쪽 번호가 없어, 앞 쪽의 마지막 이름부터 이어 받는다.
	let found = await remote(s3.list({ maxKeys: PAGE_SIZE }));
	let current = 1;
	while (current < page && found.isTruncated && found.contents?.length) {
		found = await remote(s3.list({ maxKeys: PAGE_SIZE, startAfter: found.contents.at(-1)!.key }));
		current++;
	}
	return {
		files: (found.contents ?? []).map((o) => ({ key: o.key, size: o.size ?? 0, modified: Date.parse(String(o.lastModified)) })),
		more: !!found.isTruncated,
		page: current
	};
}

/** keys 가운데 이미 있는 파일 이름 */
export async function takenNames(accountId: string, bucketId: string, keys: string[]) {
	const { own, s3 } = await open(accountId, bucketId);
	const found = await Promise.all(keys.map((key) => (own ? !!local.getObject(bucketId, key) : remote(s3.exists(key)))));
	return keys.filter((_, i) => found[i]);
}

/** 폴더와 파일 이름으로 저장할 이름을 만든다. */
function keyOf(folder: string, name: string) {
	// macOS가 보내는 풀어 쓴 한글을 합쳐, 주소에 적은 이름과 같게 한다.
	const key = `${folder}/${name}`.normalize('NFC').split('/').filter(Boolean).join('/');
	// `.`과 `..`는 브라우저가 주소에서 지우므로 받을 수 없는 이름이 된다.
	if (!name || key.split('/').some((part) => part === '.' || part === '..') || Buffer.byteLength(key) > 1024)
		throw new AppError(400, 'INVALID_REQUEST', '파일 이름이나 폴더 이름을 쓸 수 없습니다.');
	return key;
}

export async function uploadFile(accountId: string, bucketId: string, folder: string, file: File) {
	const key = keyOf(folder, file.name);
	// Garage에 올리는 파일도 화면에서는 같은 크기까지만 받는다.
	if (file.size > local.maxUpload()) throw new AppError(400, 'EntityTooLarge', `파일 하나는 ${local.maxUpload() / 1024 / 1024}MB까지 올릴 수 있습니다.`);
	const type = file.type || 'application/octet-stream';
	const { own, s3 } = await open(accountId, bucketId);
	if (!own) {
		await remote(s3.write(key, file, { type }), 120_000);
		return key;
	}
	local.checkObjectCount(own, key);
	// 누구나 받는 버킷에는 사진과 동영상의 촬영 위치를 남기지 않는다.
	const content = own.public ? await withoutLocation(file) : file;
	const written = await local.writeFile(own, content.stream() as unknown as AsyncIterable<Uint8Array>, { key });
	await local.putObject(own, key, {
		file: written.file,
		size: written.size,
		etag: written.md5.toString('hex'),
		headers: JSON.stringify({ 'content-type': type })
	});
	return key;
}

async function withoutLocation(file: File): Promise<Blob> {
	if (!mediaType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) return file;
	const data = new Uint8Array(await file.arrayBuffer());
	removeLocation(data);
	return new Blob([data]);
}

export async function removeFile(accountId: string, bucketId: string, key: string) {
	const { own, s3 } = await open(accountId, bucketId);
	if (own) await local.deleteObject(bucketId, key);
	else await remote(s3.delete(key));
}

export async function openFile(accountId: string, bucketId: string, key: string) {
	const { own, s3 } = await open(accountId, bucketId);
	if (!own) {
		const { type } = await remote(s3.stat(key));
		// S3File을 그대로 응답에 넣으면 Garage 주소로 넘겨 보내므로 내용을 받아서 전한다.
		return { body: s3.file(key).stream(), type: type || 'application/octet-stream' };
	}
	const object = local.getObject(bucketId, key);
	if (!object) throw new AppError(404, 'NoSuchKey', '파일이 없습니다.');
	const headers = JSON.parse(object.headers) as Record<string, string>;
	return { body: Bun.file(local.filePath(bucketId, object.file)), type: headers['content-type'] ?? 'application/octet-stream' };
}

/** 잠깐 쓸 키를 만들어 Garage의 S3 주소로 올리기, 받기, 지우기를 해 본다. */
export async function checkGarage(accountId: string, bucketId: string) {
	const connection = getConnection(accountId);
	const bucket = await getBucket(accountId, bucketId);
	if (bucket.storage !== 'garage' || !connection) throw new AppError(400, 'INVALID_REQUEST', 'Garage 버킷에서만 점검합니다.');
	const steps: { name: string; ok: boolean; detail: string }[] = [];
	const key = await createKey(accountId, bucketId, '점검', true);
	try {
		const s3 = new Bun.S3Client({ ...key, endpoint: connection.s3_endpoint, region: connection.region, bucket: bucket.name });
		const path = `dibibox-check-${Bun.randomUUIDv7()}.txt`;
		const step = async (name: string, work: () => Promise<unknown>) => {
			if (steps.some((s) => !s.ok)) return;
			try {
				await within(work());
				steps.push({ name, ok: true, detail: '' });
			} catch (error) {
				steps.push({ name, ok: false, detail: reason(error) });
			}
		};
		await step('올리기', () => s3.write(path, 'dibiBox check'));
		await step('받기', async () => {
			if ((await s3.file(path).text()) !== 'dibiBox check') throw new Error('받은 내용이 올린 것과 다릅니다.');
		});
		await step('삭제', () => s3.delete(path));
	} finally {
		await removeKey(accountId, bucketId, key.accessKeyId);
	}
	return steps;
}
