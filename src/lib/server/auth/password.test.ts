import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSystemDb, systemDb } from '../db/system.ts';
import { changePassword, createFirstAccount, verifyLogin, type Account } from './index.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-password-'));
const previous = process.env.DIBIBOX_DATA_DIR;
let account: Account;

beforeAll(async () => {
	process.env.DIBIBOX_DATA_DIR = dir;
	account = await createFirstAccount('tester', 'first-password');
	systemDb().run(`INSERT INTO sessions VALUES ('old', '${account.id}', 9999999999999)`);
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

const sessions = () => systemDb().query('SELECT count(*) AS n FROM sessions').get();

test('the password changes only with the current one, and ends every session', async () => {
	await expect(changePassword(account, 'wrong-password', 'second-password', 'a')).rejects.toMatchObject({
		message: '지금 비밀번호가 맞지 않습니다.'
	});
	await expect(changePassword(account, 'first-password', 'short', 'a')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
	expect(sessions()).toEqual({ n: 1 });

	await changePassword(account, 'first-password', 'second-password', 'a');
	expect(sessions()).toEqual({ n: 0 });
	await expect(verifyLogin('tester', 'first-password', 'b')).rejects.toMatchObject({ code: 'LOGIN_FAILED' });
	expect((await verifyLogin('tester', 'second-password', 'b')).id).toBe(account.id);
});
