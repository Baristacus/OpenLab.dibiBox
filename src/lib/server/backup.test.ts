import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { linkSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowDownload, backupPath, createBackup, deleteBackup, isRestoring, listBackups, onlyFileChanged, restoreBackup, takeDownload, TAR, uploadBackup } from './backup.ts';
import { createDatabase, listDatabases } from './db/databases.ts';
import { exec, query } from './db/engine.ts';
import { closeSystemDb, systemDb } from './db/system.ts';
import { authenticate, issueKey, listKeys, revokeKey } from './keys/index.ts';
import { openFile, removeFile, uploadFile } from './storage/files.ts';
import * as storage from './storage/index.ts';
import * as local from './storage/local.ts';
import { seal, unseal } from './secrets.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-backup-'));
const previous = process.env.DIBIBOX_DATA_DIR;

beforeAll(() => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts VALUES ('1', 'tester', 'x', 0)");
	systemDb().run("INSERT INTO sessions VALUES ('hash', '1', 9999999999999)");
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

const count = async (name: string) => {
	const record = listDatabases('1').find((d) => d.name === name)!;
	return (await query(record, { sql: 'SELECT count(*) FROM t', params: {} })).rows[0][0];
};
const read = async (bucket: string, key: string) => new Response((await openFile('1', bucket, key)).body).text();

test('everything comes back as it was, and the state before restoring is kept', async () => {
	const main = createDatabase({ id: '1', name: 'tester' }, 'main');
	await exec(main, { sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY)', params: {} });
	await exec(main, { sql: 'INSERT INTO t VALUES (1)', params: {} });
	const key = issueKey(main.id, 'app', 'rw');
	const bucket = await storage.createBucket('1', 'photos');
	await uploadFile('1', bucket, 'posts', new File(['cover'], '표지.txt'));
	const secret = seal('s3-secret');

	const name = await createBackup();
	expect(listBackups().map((b) => b.name)).toEqual([name]);

	// 백업 뒤에 바꾼 것
	await exec(main, { sql: 'INSERT INTO t VALUES (2)', params: {} });
	await removeFile('1', bucket, 'posts/표지.txt');
	await uploadFile('1', bucket, '', new File(['new'], 'later.txt'));
	createDatabase({ id: '1', name: 'tester' }, 'later');
	revokeKey(main.id, listKeys(main.id)[0].id);

	const before = await restoreBackup(name);
	expect(await count('main')).toBe(1);
	expect(listDatabases('1').map((d) => d.name)).toEqual(['main']);
	expect(await read(bucket, 'posts/표지.txt')).toBe('cover');
	await expect(openFile('1', bucket, 'later.txt')).rejects.toMatchObject({ code: 'NoSuchKey' });
	// 폐기한 키는 다시 살아난다. 로그인 세션은 돌아오지 않는다.
	expect(authenticate(`Bearer ${key}`, 'tester', 'main').permission).toBe('rw');
	expect(systemDb().query('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
	expect(unseal(secret)).toBe('s3-secret');
	// 임시 폴더는 남지 않는다.
	expect(readdirSync(dir).filter((n) => n.startsWith('.'))).toEqual([]);

	// 직전 상태로 다시 돌아갈 수 있다.
	await restoreBackup(before);
	expect(await count('main')).toBe(2);
	expect(listDatabases('1').map((d) => d.name).sort()).toEqual(['later', 'main']);
	expect(await read(bucket, 'later.txt')).toBe('new');
});

test('uploads are checked, and a broken backup changes nothing', async () => {
	const [{ name }] = listBackups();
	const uploaded = await uploadBackup(new File([Bun.file(backupPath(name))], 'x.tar.gz'));
	expect(uploaded).toContain('uploaded');

	await expect(uploadBackup(new File(['not an archive'], 'x.tar.gz'))).rejects.toMatchObject({ code: 'INVALID_BACKUP' });
	// 링크가 든 압축 파일은 받지 않는다.
	const evil = mkdtempSync(join(tmpdir(), 'dibibox-evil-'));
	writeFileSync(join(evil, 'manifest.json'), '{}');
	// 윈도우는 권한 없이 심볼릭 링크를 만들 수 없어 하드 링크로 확인한다.
	if (process.platform === 'win32') linkSync(join(evil, 'manifest.json'), join(evil, 'system.db'));
	else symlinkSync('/etc/hosts', join(evil, 'system.db'));
	Bun.spawnSync([TAR, '-czf', join(evil, 'out.tar.gz'), '-C', evil, 'manifest.json', 'system.db']);
	await expect(uploadBackup(new File([Bun.file(join(evil, 'out.tar.gz'))], 'x.tar.gz'))).rejects.toMatchObject({ code: 'INVALID_BACKUP' });

	// 폴더에 직접 넣은 손상된 백업으로 복구하면 지금 데이터는 그대로다.
	rmSync(join(evil, 'system.db'));
	writeFileSync(join(evil, 'system.db'), 'garbage');
	writeFileSync(join(evil, 'manifest.json'), JSON.stringify({ app: 'dibibox', format: 1 }));
	Bun.spawnSync([TAR, '-czf', join(dir, 'backups', 'broken.tar.gz'), '-C', evil, 'manifest.json', 'system.db']);
	const total = listBackups().length;
	await expect(restoreBackup('broken.tar.gz')).rejects.toMatchObject({ code: 'INVALID_BACKUP' });
	expect(await count('main')).toBe(2);
	expect(listBackups()).toHaveLength(total);
	rmSync(evil, { recursive: true, force: true });

	expect(() => backupPath('../system.db')).toThrow('백업 파일이 없습니다.');
	deleteBackup('broken.tar.gz');
	expect(listBackups().map((b) => b.name)).not.toContain('broken.tar.gz');
});

test('nothing written during a restore is silently lost, and planted sessions are dropped', async () => {
	// 세션을 심은 백업
	const stage = mkdtempSync(join(tmpdir(), 'dibibox-crafted-'));
	const source = backupPath((await createBackup()));
	await Bun.spawn([TAR, '-xzf', source, '-C', stage]).exited;
	const db = new Database(join(stage, 'system.db'));
	db.run("INSERT INTO sessions VALUES ('planted', '1', 9999999999999)");
	db.close();
	const crafted = `${stage}.tar.gz`;
	await Bun.spawn([TAR, '-czf', crafted, '-C', stage, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } }).exited;
	const uploaded = await uploadBackup(new File([await Bun.file(crafted).arrayBuffer()], 'c.tar.gz'));
	rmSync(stage, { recursive: true, force: true });
	rmSync(crafted);

	const restoring = restoreBackup(uploaded);
	// 직전 백업을 압축하기 시작할 때는 이미 요청을 받지 않아야 한다.
	while (!readdirSync(dir).some((n) => n.startsWith('.backup-') && n.endsWith('.tar.gz'))) await Bun.sleep(0);
	expect(isRestoring()).toBe(true);
	await restoring;
	expect(systemDb().query('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
	// 윈도우에는 POSIX 파일 권한이 없다.
	if (process.platform !== 'win32') expect(statSync(join(dir, 'system.db')).mode & 0o777).toBe(0o600);
});

test('a download ticket works once, and only for its own backup', () => {
	const [{ name }, other] = listBackups();
	const ticket = allowDownload(name);
	expect(takeDownload(other.name, ticket)).toBe(false);
	expect(takeDownload(name, 'guess')).toBe(false);
	expect(takeDownload(name, ticket)).toBe(true);
	expect(takeDownload(name, ticket)).toBe(false);
	expect(() => allowDownload('../secret.key')).toThrow('백업 파일이 없습니다');
});

test('only the "file changed" warning of GNU tar is let through', () => {
	const warning = 'tar: ./_files/a/b: file changed as we read it\n';
	expect(onlyFileChanged(1, warning + warning)).toBe(true);
	expect(onlyFileChanged(2, warning)).toBe(false);
	expect(onlyFileChanged(1, warning + 'tar: ./system.db: Cannot open: Permission denied\n')).toBe(false);
	expect(onlyFileChanged(1, '')).toBe(false);
});

test('a file written before the data was swapped is not listed', async () => {
	const bucket = await storage.createBucket('1', 'swapped');
	const own = local.findBucket('1', bucket)!;
	const written = await local.writeFile(own, new Blob(['late']).stream() as unknown as AsyncIterable<Uint8Array>, { key: 'late.txt' });
	// 복구가 폴더를 바꾸면 쓴 파일은 새 폴더에 없다.
	rmSync(local.filePath(bucket, written.file));
	await expect(
		local.putObject(own, 'late.txt', { file: written.file, size: written.size, etag: 'x', headers: '{}' })
	).rejects.toMatchObject({ status: 503 });
	expect(local.getObject(bucket, 'late.txt')).toBeNull();
});
