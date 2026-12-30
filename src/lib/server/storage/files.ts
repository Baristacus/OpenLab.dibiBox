import { AppError } from '../errors.ts';
import { createKey, getBucket, getConnection, removeKey } from './index.ts';
import * as local from './local.ts';

/* 관리 화면에서 파일을 올리고 지워 보는 기능. dibiBox 버킷은 직접 다루고, Garage는 S3로 한 번 점검한다. */

function owned(accountId: string, bucketId: string) {
	const bucket = local.findBucket(accountId, bucketId);
	if (!bucket) throw new AppError(404, 'BUCKET_NOT_FOUND', 'dibiBox 버킷에서만 할 수 있습니다.');
	return bucket;
}

export function listFiles(accountId: string, bucketId: string) {
	owned(accountId, bucketId);
	const { objects, next } = local.listObjects(bucketId, { prefix: '', delimiter: '', after: '', max: 100 });
	return { files: objects.map((o) => ({ key: o.key, size: o.size, modified: o.modified_at })), more: !!next };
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
	const bucket = owned(accountId, bucketId);
	const key = keyOf(folder, file.name);
	local.checkObjectCount(bucket, key);
	const written = await local.writeFile(bucket, file.stream() as unknown as AsyncIterable<Uint8Array>, { key });
	await local.putObject(bucket, key, {
		file: written.file,
		size: written.size,
		etag: written.md5.toString('hex'),
		headers: JSON.stringify({ 'content-type': file.type || 'application/octet-stream' })
	});
	return key;
}

export async function removeFile(accountId: string, bucketId: string, key: string) {
	owned(accountId, bucketId);
	await local.deleteObject(bucketId, key);
}

export function openFile(accountId: string, bucketId: string, key: string) {
	owned(accountId, bucketId);
	const object = local.getObject(bucketId, key);
	if (!object) throw new AppError(404, 'NoSuchKey', '파일이 없습니다.');
	const headers = JSON.parse(object.headers) as Record<string, string>;
	return { path: local.filePath(bucketId, object.file), type: headers['content-type'] ?? 'application/octet-stream' };
}

const within = <T>(work: Promise<T>, ms = 15_000) =>
	Promise.race([
		work,
		new Promise<never>((_, reject) => setTimeout(() => reject(new Error('응답이 없습니다. S3 주소를 확인하세요.')), ms).unref())
	]);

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
				const { code, message } = error as { code?: string; message?: string };
				steps.push({ name, ok: false, detail: [code, message].filter(Boolean).join(': ').slice(0, 300) });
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
