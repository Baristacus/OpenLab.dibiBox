import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { systemDb } from '../db/system.ts';
import { fakeGarage } from './fake-garage.ts';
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
		expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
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

	test('disconnecting leaves Garage untouched', async () => {
		const count = fake.buckets.size;
		storage.disconnect('1');
		expect(storage.getConnection('1')).toBeNull();
		expect(await storage.bucketNames('1')).toEqual([]);
		expect(fake.buckets.size).toBe(count);
		expect(await storage.listBuckets('1')).toEqual({ buckets: [], problem: '' });
	});
});
