import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { fakeGarage, fakeGarageS3 } from './fake-garage.ts';
import { listFiles, openFile, removeFile, takenNames, uploadFile } from './files.ts';
import * as storage from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-storage-'));
const previous = process.env.DIBIBOX_DATA_DIR;
const fake = fakeGarage('admin-token-for-test');
const input = { s3Endpoint: 'http://127.0.0.1:3900/', region: '', adminUrl: fake.url + '/', adminToken: 'admin-token-for-test' };

beforeAll(() => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts VALUES ('1', 'tester', 'x', 0)");
});
afterAll(() => {
	fake.stop();
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

describe('storage', () => {
	test('connects only when the token works and keeps it encrypted', async () => {
		await expect(storage.connect('1', { ...input, adminToken: 'wrong' })).rejects.toMatchObject({ code: 'STORAGE_FORBIDDEN' });
		await expect(storage.connect('1', { ...input, adminUrl: 'ftp://x' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		await expect(storage.connect('1', { ...input, adminUrl: 'http://127.0.0.1:1' })).rejects.toMatchObject({ code: 'STORAGE_UNREACHABLE' });
		expect(storage.getConnection('1')).toBeNull();
		await storage.connect('1', input);
		expect(storage.getConnection('1')).toMatchObject({ s3_endpoint: 'http://127.0.0.1:3900', region: 'garage', admin_url: fake.url });
		expect(storage.getConnection('1')).not.toHaveProperty('admin_token');
		expect(JSON.stringify(systemDb().query('SELECT * FROM storage_connections').all())).not.toContain(input.adminToken);
		// 윈도우에는 POSIX 파일 권한이 없다.
		if (process.platform !== 'win32') expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
	});

	test('buckets, quotas and keys', async () => {
		await expect(storage.createBucket('1', 'A!', 'garage')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		const id = await storage.createBucket('1', 'blog-images', 'garage');
		await expect(storage.createBucket('1', 'blog-images', 'garage')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		await expect(storage.createBucket('1', 'blog-images')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		expect(await storage.resolveBucket('1', 'blog-images')).toBe(id);
		expect(await storage.resolveBucket('1', id)).toBe(id);
		await expect(storage.resolveBucket('1', 'missing')).rejects.toMatchObject({ code: 'BUCKET_NOT_FOUND' });
		await storage.setQuotas('1', id, { maxSize: 1024, maxObjects: null });
		await expect(storage.setQuotas('1', id, { maxSize: -1, maxObjects: null })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
		const made = await storage.createKey('1', id, 'web', false);
		expect(made.secretAccessKey).toHaveLength(64);
		expect((await storage.listBuckets('1')).buckets[0]).toMatchObject({
			name: 'blog-images',
			quotas: { maxSize: 1024, maxObjects: null },
			keys: [{ name: 'web', managed: true, read: true, write: false }]
		});
		expect(await storage.bucketNames('1')).toEqual([{ id, name: 'blog-images', ref: 'blog-images', local: false }]);
		expect(await storage.removeKey('1', id, made.accessKeyId)).toEqual({ deleted: true });
		expect(fake.keys.size).toBe(0);
	});

	test('never deletes keys it did not make or still uses', async () => {
		const id = (await storage.listBuckets('1')).buckets[0].id;
		const other = await storage.createBucket('1', 'other', 'garage');
		fake.keys.set('GKexternal', { name: 'my-app', secret: 's' });
		fake.grants.set(`${id}:GKexternal`, { read: true, write: true, owner: false });
		const shared = await storage.createKey('1', id, 'shared', true);
		fake.grants.set(`${other}:${shared.accessKeyId}`, { read: true, write: false, owner: false });
		expect(await storage.removeKey('1', id, 'GKexternal')).toEqual({ deleted: false });
		expect(await storage.removeKey('1', id, shared.accessKeyId)).toEqual({ deleted: false });
		expect([...fake.keys.keys()].sort()).toEqual(['GKexternal', shared.accessKeyId].sort());
	});

	test('deletes only empty buckets with the right name', async () => {
		const [bucket] = (await storage.listBuckets('1')).buckets;
		await expect(storage.deleteBucket('1', bucket.id, 'wrong')).rejects.toMatchObject({ code: 'CONFIRM_MISMATCH' });
		fake.buckets.get(bucket.id)!.objects = 1;
		await expect(storage.deleteBucket('1', bucket.id, bucket.name)).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
		fake.buckets.get(bucket.id)!.objects = 0;
		await storage.createKey('1', bucket.id, 'temp', true);
		const before = fake.keys.size;
		await storage.deleteBucket('1', bucket.id, bucket.name);
		expect(fake.keys.size).toBe(before - 1);
	});

	test('files in a Garage bucket are handled with one hidden key', async () => {
		const s3 = fakeGarageS3(fake);
		try {
			await storage.connect('1', { ...input, s3Endpoint: s3.url });
			const id = await storage.createBucket('1', 'garage-files', 'garage');
			const before = fake.keys.size;
			expect((await listFiles('1', id)).files).toEqual([]);
			const key = await uploadFile('1', id, 'posts', new File(['hello'], '표지 & 1.txt', { type: 'text/plain' }));
			expect((await listFiles('1', id)).files).toMatchObject([{ key: 'posts/표지 & 1.txt', size: 5 }]);
			const opened = await openFile('1', id, key);
			expect([await new Response(opened.body).text(), opened.type.split(';')[0]]).toEqual(['hello', 'text/plain']);
			// 키는 하나만 만들고, 버킷 화면의 키 목록에는 보이지 않는다.
			expect(fake.keys.size).toBe(before + 1);
			expect((await storage.getBucket('1', id)).keys).toEqual([]);
			await removeFile('1', id, key);
			await expect(openFile('1', id, key)).rejects.toMatchObject({ code: 'NoSuchKey' });
			// 25개씩 나눠 보이고, 끝을 넘긴 쪽은 마지막 쪽이 된다.
			for (let i = 0; i < 26; i++) await uploadFile('1', id, 'many', new File(['x'], `${String(i).padStart(2, '0')}.txt`));
			const first = await listFiles('1', id);
			const second = await listFiles('1', id, 2);
			expect([first.files.length, first.more, first.page]).toEqual([25, true, 1]);
			expect([second.files.map((f) => f.key), second.more, second.page]).toEqual([['many/25.txt'], false, 2]);
			expect((await listFiles('1', id, 9)).page).toBe(2);
			expect(await takenNames('1', id, ['many/00.txt', 'many/none.txt'])).toEqual(['many/00.txt']);
			for (const file of [...first.files, ...second.files]) await removeFile('1', id, file.key);
			// Garage에서 키를 지워도 다시 만든다.
			for (const [keyId, value] of fake.keys) if (value.name === storage.FILE_KEY_NAME) fake.keys.delete(keyId);
			expect((await listFiles('1', id)).files).toEqual([]);
			await storage.disconnect('1');
			expect([...fake.keys.values()].filter((k) => k.name === storage.FILE_KEY_NAME)).toEqual([]);
		} finally {
			s3.stop();
			await storage.connect('1', input);
		}
	});

	test('disconnecting leaves Garage untouched', async () => {
		const count = fake.buckets.size;
		await storage.disconnect('1');
		expect(storage.getConnection('1')).toBeNull();
		expect(await storage.bucketNames('1')).toEqual([]);
		expect(fake.buckets.size).toBe(count);
		expect(await storage.listBuckets('1')).toEqual({ buckets: [], problem: '' });
	});
});
