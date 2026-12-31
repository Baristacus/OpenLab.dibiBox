/* 저장한 키를 다시 보는 길. 비밀번호 확인 없이 원문이 나가면 안 된다. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../db/databases.ts';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { authenticate, issueKey, listKeys, revealKey, revokeKey } from '../keys/index.ts';
import * as local from '../storage/local.ts';
import { createFirstAccount, type Account } from './index.ts';
import { confirmReveal } from './reveal.ts';

let dir: string;
let previous: string | undefined;
let account: Account;
let databaseId: string;

beforeAll(async () => {
	previous = process.env.DIBIBOX_DATA_DIR;
	dir = process.env.DIBIBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'dibibox-reveal-'));
	account = await createFirstAccount('tester', 'probe-only-pass-1');
	databaseId = createDatabase(account, 'main').id;
});
afterAll(() => {
	if (previous === undefined) delete process.env.DIBIBOX_DATA_DIR;
	else process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

test('an API key can be read again, is stored sealed, and is gone once revoked', () => {
	const key = issueKey(databaseId, 'app', 'rw');
	const [record] = listKeys(databaseId);
	expect(record.revealable).toBe(1);
	expect(revealKey(databaseId, record.id)).toBe(key);
	expect(JSON.stringify(systemDb().query('SELECT * FROM api_keys').all())).not.toContain(key);
	expect(() => revealKey('other-database', record.id)).toThrow('찾을 수 없');
	revokeKey(databaseId, record.id);
	expect(() => revealKey(databaseId, record.id)).toThrow('찾을 수 없');
	expect(systemDb().query('SELECT key_sealed FROM api_keys WHERE id = $id').get({ id: record.id })).toEqual({ key_sealed: null });
});

test('a key issued before sealing still works but cannot be read', () => {
	const key = issueKey(databaseId, 'old', 'ro');
	const record = listKeys(databaseId).find((k) => k.label === 'old')!;
	systemDb().query('UPDATE api_keys SET key_sealed = NULL WHERE id = $id').run({ id: record.id });
	expect(authenticate(`Bearer ${key}`, 'tester', 'main').permission).toBe('ro');
	expect(() => revealKey(databaseId, record.id)).toThrow('재발급');
});

test('a bucket secret can be read only through its own bucket', () => {
	const bucket = local.createBucket(account.id, 'photos');
	const other = local.createBucket(account.id, 'other');
	const { accessKeyId, secretAccessKey } = local.createKey(account.id, bucket, 'web', false);
	expect(local.revealSecret(account.id, bucket, accessKeyId)).toBe(secretAccessKey);
	expect(() => local.revealSecret(account.id, other, accessKeyId)).toThrow('찾을 수 없');
});

test('reading needs the password, once per session for a while', async () => {
	await expect(confirmReveal('session-a', account, '', 'address-a')).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
	await expect(confirmReveal('session-a', account, 'wrong-password', 'address-a')).rejects.toThrow('비밀번호가 맞지 않습니다.');
	await confirmReveal('session-a', account, 'probe-only-pass-1', 'address-a');
	await confirmReveal('session-a', account, '', 'address-a');
	await expect(confirmReveal('session-b', account, '', 'address-a')).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
});
