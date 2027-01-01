/*
 * 데이터 폴더 전체(system.db, 데이터베이스, dibiBox 저장소의 파일, secret.key)를 압축 파일 하나로 백업하고 되돌린다.
 * 압축 파일은 data/backups에 두며 백업에는 넣지 않는다. 압축과 풀기는 시스템의 tar를 쓴다.
 */
import { Database } from 'bun:sqlite';
import {
	chmodSync,
	copyFileSync,
	existsSync,
	linkSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import { AppError } from './errors.ts';
import { removeBenchDatabases } from './db/databases.ts';
import { vaultRunner } from './vault/runner.ts';
import { runner } from './db/runner.ts';
import { closeSystemDb, dataDir, MIGRATIONS, systemDb } from './db/system.ts';

const FORMAT = 1;
const FILE_NAME = /^[\w-][\w.-]*\.tar\.gz$/;
const NAME = /^[a-z0-9-]+$/;
const DB_PATH = /^[a-z0-9-]+\/[a-z0-9-]+\.db$/;
/** 데이터 폴더에서 백업하고 바꾸는 것. 이 밖에 계정마다의 폴더가 있다. */
const TOP = ['system.db', 'system.db-wal', 'system.db-shm', 'secret.key', '_files'];
/** 로그인 세션, 내준 토큰, 올리다 만 파일. 백업에 담지 않고, 복구한 데이터에 들어 있어도 지운다. */
const EPHEMERAL = ['sessions', 'oauth_codes', 'oauth_tokens', 'local_parts', 'local_uploads'];

// 개발 서버가 모듈을 다시 읽어도 상태가 하나이게 전역에 둔다.
const state = ((globalThis as { dibiboxBackup?: { working: boolean; restoring: boolean } }).dibiboxBackup ??= {
	working: false,
	restoring: false
});

const busy = () => new AppError(409, 'BACKUP_BUSY', '백업, 복구, 성능 측정 가운데 하나가 진행 중입니다. 잠시 뒤에 다시 시도하세요.');
export const assertIdle = () => {
	if (state.working) throw busy();
};

/** 복구하는 동안에는 다른 요청을 받지 않는다. */
export const isRestoring = () => state.restoring;

const folder = () => join(dataDir(), 'backups');
const invalid = (why: string) => new AppError(400, 'INVALID_BACKUP', `dibiBox 백업 파일이 아니거나 손상되었습니다. (${why})`);

/** 백업, 복구, 성능 측정은 한 번에 하나만 한다. */
export async function alone<T>(run: () => Promise<T>) {
	if (state.working) throw busy();
	state.working = true;
	try {
		return await run();
	} finally {
		state.working = false;
	}
}

export function listBackups() {
	if (!existsSync(folder())) return [];
	return readdirSync(folder())
		.filter((name) => FILE_NAME.test(name))
		.map((name) => {
			const stat = statSync(join(folder(), name));
			return { name, size: stat.size, created: stat.mtimeMs };
		})
		.sort((a, b) => b.created - a.created || b.name.localeCompare(a.name));
}

/** 목록에 있는 백업의 경로. 이름으로 다른 곳을 가리키지 못한다. */
export function backupPath(name: string) {
	const path = join(folder(), name);
	if (!FILE_NAME.test(name) || !existsSync(path)) throw new AppError(404, 'BACKUP_NOT_FOUND', '백업 파일이 없습니다.');
	return path;
}

export const deleteBackup = (name: string) => rmSync(backupPath(name));

/*
 * 백업에는 암호화 키까지 모두 들어 있어, 로그인한 화면만으로는 내려받지 못하게 한다.
 * 비밀번호를 확인한 뒤 한 번만, 잠깐 쓸 수 있는 표를 내준다.
 */
const DOWNLOAD_MS = 60_000;
const tickets = new Map<string, { name: string; until: number }>();

export function allowDownload(name: string) {
	backupPath(name);
	for (const [ticket, { until }] of tickets) if (until < Date.now()) tickets.delete(ticket);
	const ticket = crypto.randomUUID();
	tickets.set(ticket, { name, until: Date.now() + DOWNLOAD_MS });
	return ticket;
}

/** 표가 이 백업의 것이고 아직 쓸 수 있으면 없애고 true. */
export function takeDownload(name: string, ticket: string) {
	const found = tickets.get(ticket);
	if (!found || found.name !== name || found.until < Date.now()) return false;
	tickets.delete(ticket);
	return true;
}

function newName(label = '') {
	mkdirSync(folder(), { recursive: true, mode: 0o700 });
	const d = new Date();
	const two = (n: number) => String(n).padStart(2, '0');
	const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
	const base = `dibibox-${stamp}${label && `-${label}`}`;
	let name = `${base}.tar.gz`;
	for (let n = 2; existsSync(join(folder(), name)); n++) name = `${base}-${n}.tar.gz`;
	return name;
}

/*
 * 백업에 담는 저장소 파일은 링크라서, 압축하는 동안 원본이 지워지면 GNU tar(Linux)는 링크 수가 바뀐 것을
 * "file changed as we read it"으로 알리고 1로 끝난다. 저장소 파일의 내용은 고쳐 쓰지 않으므로 압축은 온전하다.
 */
export const onlyFileChanged = (code: number, problem: string) =>
	code === 1 && problem.trim() !== '' && problem.trim().split('\n').every((line) => line.endsWith(': file changed as we read it'));

// 윈도우에서는 PATH에 있는 다른 tar(Git의 GNU tar 등)가 'C:'를 원격 호스트로 읽으므로 시스템의 것을 지정한다.
export const TAR = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

async function tar(args: string[], creating = false) {
	// macOS의 tar가 확장 속성을 별도 파일(._*)로 넣지 않게 한다.
	const child = Bun.spawn([TAR, ...args], { env: { ...process.env, COPYFILE_DISABLE: '1', LC_ALL: 'C' }, stdout: 'pipe', stderr: 'pipe' });
	const [out, problem, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
	if (code !== 0 && !(creating && onlyFileChanged(code, problem))) throw new Error(`tar ${code}: ${problem.slice(0, 500)}`);
	// 윈도우의 tar는 목록을 CRLF로 낸다.
	return out.split(/\r?\n/).filter(Boolean);
}

/** 데이터베이스를 쓰는 중이어도 한 시점의 내용을 새 파일로 복사한다. */
function copyDatabase(from: string, to: string) {
	mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
	const db = new Database(from, { readwrite: true });
	try {
		db.run('PRAGMA busy_timeout = 5000');
		db.query('VACUUM INTO ?').run(to);
	} finally {
		db.close();
	}
	chmodSync(to, 0o600);
}

/** 암호 DB의 로그인은 백업에 남기거나 되살리지 않는다. */
function clearVaultSessions(path: string) {
	const db = new Database(path, { readwrite: true });
	try {
		db.run('DELETE FROM _sessions');
	} finally {
		db.close();
	}
}

/**
 * 지금 내용을 stage에 모은다. 중간에 await가 없어, 그동안 다른 요청이 파일을 올리거나 지울 수 없으므로
 * 파일 목록과 파일이 어긋나지 않는다. 파일은 복사하지 않고 링크만 걸어 빠르게 끝낸다.
 */
function collect(stage: string) {
	// 측정 중에는 백업하지 않으므로, 여기 남은 측정 데이터베이스는 서버가 꺼지며 남긴 것이다.
	removeBenchDatabases();
	mkdirSync(stage, { recursive: true, mode: 0o700 });
	const system = join(stage, 'system.db');
	systemDb().query('VACUUM INTO ?').run(system);
	chmodSync(system, 0o600);

	const db = new Database(system, { readwrite: true });
	try {
		for (const table of EPHEMERAL) db.run(`DELETE FROM ${table}`);
		for (const { file_path, kind } of db.query('SELECT file_path, kind FROM databases').all() as { file_path: string; kind: string }[]) {
			copyDatabase(join(dataDir(), file_path), join(stage, file_path));
			if (kind === 'vault') clearVaultSessions(join(stage, file_path));
		}
		for (const { bucket_id, file } of db.query('SELECT bucket_id, file FROM local_objects').all() as { bucket_id: string; file: string }[]) {
			const relative = join('_files', bucket_id, file);
			mkdirSync(dirname(join(stage, relative)), { recursive: true, mode: 0o700 });
			try {
				linkSync(join(dataDir(), relative), join(stage, relative));
			} catch {
				copyFileSync(join(dataDir(), relative), join(stage, relative));
			}
		}
	} finally {
		db.close();
	}
	const key = join(dataDir(), 'secret.key');
	if (existsSync(key)) copyFileSync(key, join(stage, 'secret.key'));
	writeFileSync(join(stage, 'manifest.json'), JSON.stringify({ app: 'dibibox', format: FORMAT, schema: MIGRATIONS.length, created: Date.now() }));
}

async function write(label = '') {
	const stage = join(dataDir(), `.backup-${Bun.randomUUIDv7()}`);
	const partial = `${stage}.tar.gz`;
	try {
		collect(stage);
		await tar(['-czf', partial, '-C', stage, '.'], true);
		chmodSync(partial, 0o600);
		const name = newName(label);
		renameSync(partial, join(folder(), name));
		return name;
	} finally {
		rmSync(stage, { recursive: true, force: true });
		rmSync(partial, { force: true });
	}
}

export const createBackup = () => alone(() => write());

/** 압축을 풀기 전에 담긴 것을 확인한다. 폴더 밖을 가리키는 이름과 링크는 받지 않는다. */
async function inspect(path: string) {
	let names: string[], details: string[];
	try {
		names = await tar(['-tzf', path]);
		details = await tar(['-tvzf', path]);
	} catch {
		throw invalid('압축을 읽을 수 없음');
	}
	if (names.some((name) => name.startsWith('/') || name.split('/').includes('..'))) throw invalid('잘못된 경로');
	if (details.some((line) => line[0] !== '-' && line[0] !== 'd')) throw invalid('파일이 아닌 항목');
	const plain = new Set(names.map((name) => name.replace(/^\.\//, '')));
	if (!plain.has('manifest.json') || !plain.has('system.db')) throw invalid('필요한 파일이 없음');
}

/** 다른 곳에서 가져온 백업을 목록에 넣는다. */
export async function uploadBackup(file: File) {
	const name = newName('uploaded');
	const partial = join(dataDir(), `.upload-${Bun.randomUUIDv7()}`);
	try {
		await Bun.write(partial, file);
		chmodSync(partial, 0o600);
		await inspect(partial);
		renameSync(partial, join(folder(), name));
		return name;
	} finally {
		rmSync(partial, { force: true });
	}
}

const isFile = (path: string) => existsSync(path) && lstatSync(path).isFile();

function checkDatabase(path: string, journal: boolean) {
	if (!isFile(path)) throw invalid('데이터베이스 파일이 없음');
	const db = new Database(path, { readwrite: true });
	try {
		const row = db.query('PRAGMA integrity_check').get() as { integrity_check: string };
		if (row.integrity_check !== 'ok') throw invalid('데이터베이스가 손상됨');
		if (journal) db.run('PRAGMA journal_mode = WAL');
	} catch (error) {
		throw error instanceof AppError ? error : invalid('데이터베이스가 손상됨');
	} finally {
		db.close();
	}
}

/** 풀어 놓은 백업이 쓸 수 있는 것인지 확인하고 계정 이름을 돌려준다. */
function check(stage: string) {
	const manifestPath = join(stage, 'manifest.json');
	const manifest = isFile(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null;
	if (manifest?.app !== 'dibibox' || manifest.format !== FORMAT) throw invalid('알 수 없는 형식');

	const system = join(stage, 'system.db');
	checkDatabase(system, false);
	const db = new Database(system, { readwrite: true });
	try {
		const { user_version } = db.query('PRAGMA user_version').get() as { user_version: number };
		if (user_version > MIGRATIONS.length) throw new AppError(400, 'NEWER_BACKUP', '더 새 버전의 dibiBox에서 만든 백업입니다. dibiBox를 먼저 업데이트하세요.');
		const accounts = (db.query('SELECT name FROM accounts').all() as { name: string }[]).map((a) => a.name);
		if (!accounts.length || accounts.some((name) => !NAME.test(name) || name === 'backups')) throw invalid('계정 정보');
		for (const { file_path } of db.query('SELECT file_path FROM databases').all() as { file_path: string }[]) {
			if (!DB_PATH.test(file_path)) throw invalid('데이터베이스 경로');
			checkDatabase(join(stage, file_path), true);
		}
		for (const { bucket_id, file } of db.query('SELECT bucket_id, file FROM local_objects').all() as { bucket_id: string; file: string }[])
			if (!/^[\w-]+$/.test(bucket_id) || !/^[\w-]+$/.test(file) || !isFile(join(stage, '_files', bucket_id, file))) throw invalid('저장소 파일이 없음');
		return accounts;
	} catch (error) {
		if (error instanceof AppError) throw error;
		throw invalid('내용을 읽을 수 없음');
	} finally {
		db.close();
	}
}

/** 지금 데이터를 old로 옮기고 stage의 것을 가져온다. 도중에 실패하면 옮긴 것을 되돌린다. */
function swap(stage: string, old: string, items: string[]) {
	const moved: [string, string][] = [];
	const move = (from: string, to: string) => {
		if (!existsSync(from)) return;
		renameSync(from, to);
		moved.push([from, to]);
	};
	try {
		mkdirSync(old, { mode: 0o700 });
		for (const item of items) move(join(dataDir(), item), join(old, item));
		for (const item of items) move(join(stage, item), join(dataDir(), item));
	} catch (error) {
		for (const [from, to] of moved.reverse()) renameSync(to, from);
		throw error;
	}
}

/** 백업의 내용으로 전부 바꾼다. 바꾸기 직전의 상태는 새 백업으로 남기고 그 이름을 돌려준다. */
export function restoreBackup(name: string) {
	return alone(async () => {
		const path = backupPath(name);
		const stage = join(dataDir(), `.restore-${Bun.randomUUIDv7()}`);
		const old = `${stage}-old`;
		try {
			await inspect(path);
			mkdirSync(stage, { mode: 0o700 });
			await tar(['-xzf', path, '-C', stage]);
			const restored = check(stage);
			// 직전 백업을 만드는 동안 받은 쓰기는 사라지므로, 백업하기 전부터 요청을 받지 않는다.
			state.restoring = true;
			let before: string;
			try {
				await Promise.all([runner.idle(), vaultRunner.idle()]);
				before = await write('before-restore');
				// 압축하는 동안에도, 앞서 받은 요청이 SQL을 실행할 수 있다.
				await Promise.all([runner.idle(), vaultRunner.idle()]);
				const current = (systemDb().query('SELECT name FROM accounts').all() as { name: string }[]).map((a) => a.name);
				const folders = [...new Set([...current, ...restored])].filter((account) => account !== 'backups');
				closeSystemDb();
				swap(stage, old, [...TOP, ...folders]);
				// 바꾼 데이터를 바로 열어, 이전 버전의 백업이면 지금 구조로 옮긴다.
				// 손댄 백업에 심은 세션이나 토큰으로 들어오지 못하게 비운다.
				for (const table of EPHEMERAL) systemDb().run(`DELETE FROM ${table}`);
				const vaults = systemDb().query("SELECT file_path FROM databases WHERE kind = 'vault'").all() as { file_path: string }[];
				for (const { file_path } of vaults) clearVaultSessions(join(dataDir(), file_path));
			} finally {
				state.restoring = false;
			}
			rmSync(old, { recursive: true, force: true });
			return before;
		} finally {
			rmSync(stage, { recursive: true, force: true });
		}
	});
}
