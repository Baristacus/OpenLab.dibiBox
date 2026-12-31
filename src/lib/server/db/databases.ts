import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AppError } from '../errors.ts';
import { assertName } from './names.ts';
import { dataDir, newId, systemDb } from './system.ts';
import { runner } from './runner.ts';

export interface DbRecord {
	id: string;
	account_id: string;
	name: string;
	file_path: string;
	size_bytes: number;
	created_at: number;
	last_used_at: number | null;
}

/** file_path는 데이터 폴더 기준 상대 경로라서 폴더를 옮겨도 그대로 쓸 수 있다. */
export function filePath(record: Pick<DbRecord, 'file_path'>) {
	return join(dataDir(), record.file_path);
}

export function listDatabases(accountId: string) {
	return systemDb()
		.query('SELECT * FROM databases WHERE account_id = $accountId AND name != $bench ORDER BY name')
		.all({ accountId, bench: BENCH_DATABASE }) as DbRecord[];
}

/** 성능 측정에 쓰는 임시 데이터베이스 이름. 밑줄은 사용자가 쓸 수 없어 겹치지 않고, 목록에도 보이지 않는다. */
export const BENCH_DATABASE = '_bench';

export function createBenchDatabase(account: { id: string; name: string }): DbRecord {
	removeBenchDatabases();
	const relative = `${account.name}/${BENCH_DATABASE}.db`;
	const path = join(dataDir(), relative);
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const db = new Database(path, { create: true });
	db.run('PRAGMA journal_mode = WAL');
	db.close();
	systemDb()
		.query('INSERT INTO databases (id, account_id, name, file_path, size_bytes, created_at) VALUES ($id, $accountId, $name, $path, 0, $now)')
		.run({ id: newId(), accountId: account.id, name: BENCH_DATABASE, path: relative, now: Date.now() });
	return getDatabase(account.id, BENCH_DATABASE);
}

/** 측정 데이터베이스를 지운다. 측정 중에 서버가 꺼져 남은 것도 지운다. 측정이 돌지 않을 때만 부른다. */
export function removeBenchDatabases() {
	const rows = systemDb().query('SELECT * FROM databases WHERE name = $name').all({ name: BENCH_DATABASE }) as DbRecord[];
	for (const record of rows) {
		systemDb().query('DELETE FROM databases WHERE id = $id').run({ id: record.id });
		rmSync(filePath(record), { force: true });
		removeSidecars(filePath(record));
	}
}

export function getDatabase(accountId: string, name: string): DbRecord {
	const row = systemDb()
		.query('SELECT * FROM databases WHERE account_id = $accountId AND name = $name')
		.get({ accountId, name }) as DbRecord | null;
	if (!row) throw new AppError(404, 'DB_NOT_FOUND', '데이터베이스를 찾을 수 없습니다.');
	return row;
}

export function createDatabase(account: { id: string; name: string }, name: string): DbRecord {
	assertName(name, '데이터베이스 이름');
	const exists = systemDb()
		.query('SELECT 1 FROM databases WHERE account_id = $id AND name = $name')
		.get({ id: account.id, name });
	if (exists) throw new AppError(409, 'DB_EXISTS', '같은 이름의 데이터베이스가 이미 있습니다.');

	const relative = `${account.name}/${name}.db`;
	const path = join(dataDir(), relative);
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	if (existsSync(path))
		throw new AppError(409, 'FILE_EXISTS', `데이터 폴더에 ${relative} 파일이 이미 있어 만들지 않았습니다.`);
	const db = new Database(path, { create: true });
	db.run('PRAGMA journal_mode = WAL');
	db.close();

	systemDb()
		.query(
			'INSERT INTO databases (id, account_id, name, file_path, size_bytes, created_at) VALUES ($id, $accountId, $name, $path, $size, $now)'
		)
		.run({ id: newId(), accountId: account.id, name, path: relative, size: statSync(path).size, now: Date.now() });
	return getDatabase(account.id, name);
}

function removeSidecars(path: string) {
	for (const suffix of ['-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true });
}

export async function deleteDatabase(accountId: string, name: string) {
	const record = getDatabase(accountId, name);
	await runner.exclusive(filePath(record), () => {
		const path = filePath(record);
		systemDb().query('DELETE FROM databases WHERE id = $id').run({ id: record.id });
		rmSync(path, { force: true });
		for (const suffix of ['.before-restore', '.before-migrate', '.before-migrate.tmp', '.before-migrate.dryrun'])
			rmSync(path + suffix, { force: true });
		removeSidecars(path);
	});
}

/** 데이터베이스를 썼거나 읽은 뒤 크기와 마지막 사용 시각을 남긴다. */
export function touchDatabase(record: DbRecord) {
	const path = filePath(record);
	// SQL을 기다리는 사이에 지워졌을 수 있다. 보조 파일(-wal)은 다른 실행기가 닫으면서 언제든 없어지므로,
	// 있는지 확인한 뒤 읽지 않고 한 번에 읽는다.
	const file = statSync(path, { throwIfNoEntry: false });
	if (!file) return;
	const size = file.size + (statSync(path + '-wal', { throwIfNoEntry: false })?.size ?? 0);
	systemDb()
		.query('UPDATE databases SET size_bytes = $size, last_used_at = $now WHERE id = $id')
		.run({ size, now: Date.now(), id: record.id });
}

export function backupDatabase(record: DbRecord): Uint8Array<ArrayBuffer> {
	const db = new Database(filePath(record), { readwrite: true });
	try {
		return new Uint8Array(db.serialize());
	} finally {
		db.close();
	}
}

export async function restoreDatabase(record: DbRecord, bytes: Uint8Array) {
	const invalid = new AppError(400, 'INVALID_BACKUP', 'SQLite 백업 파일이 아니거나 손상되었습니다.');
	const header = new TextDecoder().decode(bytes.subarray(0, 16));
	if (header !== 'SQLite format 3\0') throw invalid;

	const path = filePath(record);
	await runner.exclusive(path, () => {
		const temp = `${path}.restoring`;
		try {
			writeFileSync(temp, bytes, { mode: 0o600 });
			try {
				const check = new Database(temp, { readwrite: true });
				try {
					const row = check.query('PRAGMA integrity_check').get() as { integrity_check: string };
					if (row.integrity_check !== 'ok') throw invalid;
					check.run('PRAGMA journal_mode = WAL');
				} finally {
					check.close();
				}
			} catch {
				throw invalid;
			}
			// 덮어쓰기 전에 지금 내용을 남겨 둔다(WAL 내용까지 포함).
			writeFileSync(`${path}.before-restore`, backupDatabase(record), { mode: 0o600 });
			removeSidecars(path);
			renameSync(temp, path);
			touchDatabase(record);
		} finally {
			rmSync(temp, { force: true });
			removeSidecars(temp);
		}
	});
}
