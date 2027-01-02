import { Database } from 'bun:sqlite';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AppError } from '../errors.ts';
import { assertName } from './names.ts';
import { dataDir, newId, systemDb, USED_INTERVAL } from './system.ts';
import { runner } from './runner.ts';
import { vaultRunner } from '../vault/runner.ts';
import { asAppError } from '../vault/limit.ts';
import type { TableSpec } from '../vault/schema.ts';

export interface DbRecord {
	id: string;
	account_id: string;
	name: string;
	file_path: string;
	size_bytes: number;
	created_at: number;
	last_used_at: number | null;
	kind: 'normal' | 'vault';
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

/** 새 데이터베이스가 쓸 파일 경로를 정한다. 같은 이름이나 남은 파일이 있으면 거절한다. */
function reserve(account: { id: string; name: string }, name: string) {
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
	return { relative, path };
}

function register(accountId: string, name: string, relative: string, kind: DbRecord['kind']) {
	systemDb()
		.query(
			'INSERT INTO databases (id, account_id, name, file_path, size_bytes, created_at, kind) VALUES ($id, $accountId, $name, $path, $size, $now, $kind)'
		)
		.run({ id: newId(), accountId, name, path: relative, size: statSync(join(dataDir(), relative)).size, now: Date.now(), kind });
	return getDatabase(accountId, name);
}

/** 계정 이름과 데이터베이스 이름으로 찾는다. 사용자 키는 키 자체를 암호 DB가 확인한다. */
export function findDatabase(account: string, database: string) {
	return systemDb()
		.query('SELECT d.* FROM databases d JOIN accounts a ON a.id = d.account_id WHERE a.name = $account AND d.name = $database')
		.get({ account, database }) as DbRecord | null;
}

export function createDatabase(account: { id: string; name: string }, name: string): DbRecord {
	const { relative, path } = reserve(account, name);
	const db = new Database(path, { create: true });
	// 서버의 다른 사용자가 읽지 못하게 한다. 보조 파일은 이 파일의 권한을 따르므로 WAL을 켜기 전에 정한다.
	chmodSync(path, 0o600);
	db.run('PRAGMA journal_mode = WAL');
	db.close();
	return register(account.id, name, relative, 'normal');
}

/** 암호 DB는 첫 사용자와 함께 만든다. 복구 키는 여기서 한 번만 받는다. */
export async function createVaultDatabase(
	account: { id: string; name: string },
	name: string,
	tables: TableSpec[],
	login: string,
	password: string
) {
	const { relative, path } = reserve(account, name);
	const { recoveryKey } = await asAppError(() => vaultRunner.create(path, tables, login, password));
	try {
		return { record: register(account.id, name, relative, 'vault'), recoveryKey };
	} catch (error) {
		// 같은 이름이 그사이에 등록됐으면 방금 만든 파일을 남기지 않는다.
		rmSync(path, { force: true });
		removeSidecars(path);
		throw error;
	}
}

const poolFor = (record: DbRecord) => (record.kind === 'vault' ? vaultRunner : runner);

function removeSidecars(path: string) {
	for (const suffix of ['-wal', '-shm', '-journal']) rmSync(path + suffix, { force: true });
}

export async function deleteDatabase(accountId: string, name: string) {
	const record = getDatabase(accountId, name);
	await poolFor(record).exclusive(filePath(record), () => {
		const path = filePath(record);
		systemDb().query('DELETE FROM databases WHERE id = $id').run({ id: record.id });
		rmSync(path, { force: true });
		for (const suffix of ['.before-restore', '.before-migrate', '.before-migrate.tmp', '.before-migrate.dryrun'])
			rmSync(path + suffix, { force: true });
		removeSidecars(path);
	});
}

/** 데이터베이스를 썼거나 읽은 뒤 크기와 마지막 사용 시각을 남긴다. */
/** 크기와 마지막 사용 시각을 기록한다. changed는 복원, 구조 변경처럼 바로 반영할 때 쓴다. */
export function touchDatabase(record: DbRecord, changed = false) {
	const path = filePath(record);
	// SQL을 기다리는 사이에 지워졌을 수 있다. 보조 파일(-wal)은 다른 실행기가 닫으면서 언제든 없어지므로,
	// 있는지 확인한 뒤 읽지 않고 한 번에 읽는다.
	const file = statSync(path, { throwIfNoEntry: false });
	if (!file) return;
	const size = file.size + (statSync(path + '-wal', { throwIfNoEntry: false })?.size ?? 0);
	const now = Date.now();
	systemDb()
		.query(
			'UPDATE databases SET size_bytes = $size, last_used_at = $now WHERE id = $id AND (last_used_at IS NULL OR last_used_at <= $before)'
		)
		.run({ size, now, before: changed ? now : now - USED_INTERVAL, id: record.id });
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
	await poolFor(record).exclusive(path, () => {
		const temp = `${path}.restoring`;
		try {
			writeFileSync(temp, bytes, { mode: 0o600 });
			try {
				const check = new Database(temp, { readwrite: true });
				try {
					const row = check.query('PRAGMA integrity_check').get() as { integrity_check: string };
					if (row.integrity_check !== 'ok') throw invalid;
					if (record.kind === 'vault') {
						// 암호 DB에는 암호 DB 백업만 넣는다. 백업 안의 로그인은 되살리지 않는다.
						check.run('SELECT 1 FROM _users LIMIT 1');
						check.run('DELETE FROM _sessions');
					}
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
			touchDatabase(record, true);
		} finally {
			rmSync(temp, { force: true });
			removeSidecars(temp);
		}
	});
}
