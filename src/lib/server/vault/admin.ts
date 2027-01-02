/*
 * 관리 화면에서 하는 암호 DB 작업. 관리자는 구조를 바꿀 수 있고, MCP용 키는 마스터 계정의 아이디와 비밀번호를 확인해야 다룬다.
 * 데이터는 여기서도 볼 수 없다.
 */
import { AppError } from '../errors.ts';
import { filePath, type DbRecord } from '../db/databases.ts';
import { asAppError, limited, loginKey } from './limit.ts';
import { vaultRunner } from './runner.ts';

const TYPES = ['TEXT', 'INTEGER', 'REAL', 'BLOB'];

export const vaultTables = (record: DbRecord) =>
	asAppError(async () => {
		const tables = await vaultRunner.call(filePath(record), 'describe');
		return tables.map((table) => ({ name: table.name, columns: table.columns }));
	});

interface ColumnInput {
	name: string;
	type: string;
	notNull: boolean;
}

function definition({ type, notNull }: ColumnInput) {
	if (!TYPES.includes(type)) throw new AppError(400, 'INVALID_SCHEMA', '지원하지 않는 열 타입입니다.');
	return notNull ? `${type} NOT NULL` : type;
}

/** 화면에서 온 값으로 구조를 바꾼다. 열 정의는 여기서 만들어 임의의 SQL이 섞이지 않게 한다. */
export function changeTables(record: DbRecord, raw: string) {
	const bad = new AppError(400, 'INVALID_REQUEST', '요청을 읽을 수 없습니다.');
	let input: { op?: string; table?: string; column?: ColumnInput; columns?: ColumnInput[] };
	try {
		input = JSON.parse(raw);
	} catch {
		throw bad;
	}
	const { op, table, column, columns } = input;
	if (typeof table !== 'string') throw bad;
	return asAppError(async () => {
		const path = filePath(record);
		if (op === 'dropTable') return vaultRunner.call(path, 'migrate', [{ op, table }]);
		if (op === 'addColumn' && column)
			return vaultRunner.call(path, 'migrate', [{ op, table, column: String(column.name), definition: definition(column) }]);
		if (op === 'addTable' && Array.isArray(columns) && columns.length) {
			const names = columns.map((c) => String(c.name));
			if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
				throw new AppError(400, 'INVALID_SCHEMA', '열 이름이 겹칩니다.');
			const spec = Object.fromEntries(columns.map((c) => [String(c.name), definition(c)]));
			return vaultRunner.call(path, 'migrate', [{ op, table: { name: table, columns: spec } }]);
		}
		throw bad;
	});
}

export const structureAllowed = (record: DbRecord) =>
	asAppError(async () => (await vaultRunner.call(filePath(record), 'structure')).allowed);

export const allowStructure = (record: DbRecord, allowed: boolean) =>
	asAppError(() => vaultRunner.call(filePath(record), 'setStructureApi', allowed));

/** 아이디와 비밀번호를 확인한 동안만 로그인해 일하고 바로 로그아웃한다. */
function asUser<T>(record: DbRecord, login: string, password: string, work: (path: string, token: string) => Promise<T>) {
	const path = filePath(record);
	return limited(loginKey(record, 'login', login), () =>
		asAppError(async () => {
			const { token } = await vaultRunner.call(path, 'login', login, password);
			try {
				return await work(path, token);
			} finally {
				await vaultRunner.call(path, 'logout', token).catch(() => {});
			}
		})
	);
}

const noUser = () => new AppError(404, 'NOT_FOUND', '그 아이디의 사용자가 없습니다.');

export const userCount = (record: DbRecord) => asAppError(() => vaultRunner.call(filePath(record), 'userCount'));

export const findUser = (record: DbRecord, login: string) =>
	asAppError(async () => {
		const info = await vaultRunner.call(filePath(record), 'userInfo', login);
		if (!info) throw noUser();
		return { login, ...info };
	});

/** 마스터 계정을 확인하고 MCP용 키의 원문을 돌려준다. */
export const revealMasterKey = (record: DbRecord, login: string, password: string, id: string) =>
	asUser(record, login, password, async (path, token) => {
		await vaultRunner.call(path, 'requireMaster', token);
		return vaultRunner.call(path, 'revealKey', token, id);
	});

/** 복구 키로 마스터 계정의 비밀번호를 바꾼다. 새 복구 키는 이때 한 번만 나온다. */
export const recoverMaster = (record: DbRecord, login: string, recoveryKey: string, newPassword: string) =>
	limited(loginKey(record, 'recover', login), () =>
		asAppError(() => vaultRunner.call(filePath(record), 'recover', login, recoveryKey, newPassword, true))
	);

/** 사용자와 그 데이터를 지운다. 아이디는 잠겨 저장돼 목록이 없으므로 정확히 입력해야 한다. */
export const deleteUser = (record: DbRecord, login: string) =>
	asAppError(async () => {
		if (!(await vaultRunner.call(filePath(record), 'adminDelete', login))) throw noUser();
	});

export type MasterKeyChange =
	| { intent: 'list' }
	| { intent: 'issue'; label: string; write: boolean }
	| { intent: 'reissue' | 'revoke'; id: string };

/** 마스터 계정을 확인하고 그 계정의 MCP용 키를 바꾼 뒤 목록을 돌려준다. 새 키는 이때 한 번만 나온다. */
export const masterKeys = (record: DbRecord, login: string, password: string, change: MasterKeyChange) =>
	asUser(record, login, password, async (path, token) => {
		await vaultRunner.call(path, 'requireMaster', token);
		let userKey: string | undefined;
		if (change.intent === 'issue')
			({ key: userKey } = await vaultRunner.call(path, 'createApiKey', token, password, { label: change.label.trim(), write: change.write }));
		if (change.intent === 'reissue') ({ key: userKey } = await vaultRunner.call(path, 'reissueApiKey', token, password, change.id));
		if (change.intent === 'revoke' && !(await vaultRunner.call(path, 'revokeKey', token, change.id)))
			throw new AppError(404, 'KEY_NOT_FOUND', '키를 찾을 수 없습니다.');
		return { userKey, userKeys: await vaultRunner.call(path, 'listKeys', token) };
	});
