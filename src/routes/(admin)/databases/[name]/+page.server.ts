import { statSync } from 'node:fs';
import { error, fail, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { deleteDatabase, getDatabase, restoreDatabase } from '#lib/server/db/databases.ts';
import { beforeMigratePath, exec, query, schema } from '#lib/server/db/engine.ts';
import { issueKey, listKeys, reissueKey, revokeKey, type Permission } from '#lib/server/keys/index.ts';
import { bodyLimit } from '#lib/server/limit.ts';
import { listGrants, revokeGrant } from '#lib/server/oauth/index.ts';

import { changeTables, deleteUser, findUser, userCount, vaultTables, masterKeys, recoverMaster, structureAllowed, allowStructure, type MasterKeyChange } from '#lib/server/vault/admin.ts';

import { changeSql, type Change } from '#lib/table-sql.js';

const PAGE_SIZE = 50;

function find(accountId: string, name: string) {
	try {
		return getDatabase(accountId, name);
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
}

export const load = async ({ locals, params, url }) => {
	const record = find(locals.account!.id, params.name);
	const vault = record.kind === 'vault' ? await vaultTables(record) : null;
	// 암호 DB의 데이터는 관리 화면에서도 볼 수 없다. 아래의 데이터 항목은 비워 둔다.
	const { tables } = vault ? { tables: [] } : await schema(record);
	const selected = tables.find((t) => t.name === url.searchParams.get('table')) ?? tables[0];
	const page = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1);
	let view: { columns: string[]; rows: unknown[][]; more: boolean; message?: string } | null = null;
	if (selected) {
		try {
			const quoted = `"${selected.name.replaceAll('"', '""')}"`;
			const result = await query(record, {
				sql: `SELECT * FROM ${quoted} LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}`,
				params: {}
			});
			view = { columns: result.columns, rows: result.rows.slice(0, PAGE_SIZE), more: result.rows.length > PAGE_SIZE };
		} catch (cause) {
			if (!(cause instanceof AppError)) throw cause;
			view = { columns: [], rows: [], more: false, message: cause.message };
		}
	}
	return {
		database: record,
		vault,
		userCount: vault ? await userCount(record) : 0,
		structureAllowed: vault ? await structureAllowed(record) : false,
		tables: tables.map((t) => ({ name: t.name, type: t.type, sql: t.sql, columns: t.columns })),
		selected: selected?.name ?? null,
		page,
		view,
		maxUpload: bodyLimit(),
		migratedAt: statSync(beforeMigratePath(record), { throwIfNoEntry: false })?.mtimeMs ?? null,
		keys: listKeys(record.id),
		grants: listGrants(record.id)
	};
};

export const actions = {
	issue: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const form = await request.formData();
		return attempt(() => ({
			key: issueKey(record.id, String(form.get('label') ?? ''), String(form.get('permission')) as Permission)
		}));
	},
	reissue: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const id = String((await request.formData()).get('id'));
		return attempt(() => ({ key: reissueKey(record.id, id) }));
	},
	revoke: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const id = String((await request.formData()).get('id'));
		return attempt(() => {
			revokeKey(record.id, id);
			return { revoked: true };
		});
	},
	disconnect: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const id = String((await request.formData()).get('id'));
		return attempt(() => {
			revokeGrant(record.id, id);
			return { disconnected: true };
		});
	},
	vaultTable: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const change = String((await request.formData()).get('change') ?? '');
		const result = await attempt(async () => {
			await changeTables(record, change);
			return {};
		});
		if ('data' in result) return fail(result.status, { tableMessage: result.data.message });
		return { changed: true };
	},
	userKey: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const form = await request.formData();
		const text = (name: string) => String(form.get(name) ?? '');
		const intent = text('intent');
		const change: MasterKeyChange =
			intent === 'issue'
				? { intent, label: text('label'), write: text('permission') === 'rw' }
				: intent === 'reissue' || intent === 'revoke'
					? { intent, id: text('id') }
					: { intent: 'list' };
		return attempt(() => masterKeys(record, text('login'), text('password'), change));
	},
	structureApi: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const allowed = (await request.formData()).get('allowed') === '1';
		return attempt(async () => {
			if (record.kind !== 'vault') throw new AppError(400, 'INVALID_REQUEST', '암호 DB에서만 쓸 수 있습니다.');
			await allowStructure(record, allowed);
			return {};
		});
	},
	masterPassword: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const form = await request.formData();
		const text = (name: string) => String(form.get(name) ?? '');
		return attempt(async () => {
			if (record.kind !== 'vault') throw new AppError(400, 'INVALID_REQUEST', '암호 DB에서만 쓸 수 있습니다.');
			if (text('password') !== text('confirm')) throw new AppError(400, 'PASSWORD_MISMATCH', '새 비밀번호가 서로 다릅니다.');
			const { recoveryKey } = await recoverMaster(record, text('login'), text('recoveryKey').trim(), text('password'));
			return { recoveryKey };
		});
	},
	// 아이디는 주소가 아니라 본문으로 받는다. 주소는 리버스 프록시의 기록에 남는다.
	findUser: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const login = String((await request.formData()).get('login') ?? '').trim();
		const result = await attempt(async () => {
			if (record.kind !== 'vault') throw new AppError(400, 'INVALID_REQUEST', '암호 DB에서만 쓸 수 있습니다.');
			return { foundUser: await findUser(record, login) };
		});
		if ('data' in result) return fail(result.status, { userMessage: result.data.message });
		return result;
	},
	deleteUser: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const login = String((await request.formData()).get('login') ?? '').trim();
		return attempt(async () => {
			if (record.kind !== 'vault') throw new AppError(400, 'INVALID_REQUEST', '암호 DB에서만 쓸 수 있습니다.');
			await deleteUser(record, login);
			return { userDeleted: login };
		});
	},
	// 관리 화면의 SQL 실행기: 읽기 문장은 읽기 전용으로, 나머지는 /exec와 같은 규칙으로 실행한다.
	sql: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const sql = String((await request.formData()).get('sql') ?? '');
		const result = await attempt(async () => {
			try {
				return { ...(await query(record, { sql, params: {} })), changes: null };
			} catch (cause) {
				if (!(cause instanceof AppError) || cause.code !== 'WRITE_NOT_ALLOWED') throw cause;
				return { columns: [], rows: [], ms: null, changes: (await exec(record, { sql, params: {} })).changes };
			}
		});
		if ('status' in result) return result;
		return { result };
	},
	// 테이블 관리: 화면이 보여 준 것과 같은 함수로 SQL을 만들어 실행한다.
	table: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const raw = String((await request.formData()).get('change') ?? '');
		let change: Change;
		let sql: string;
		try {
			change = JSON.parse(raw);
			sql = changeSql(change);
		} catch (cause) {
			return fail(400, { tableMessage: (cause as Error).message });
		}
		const result = await attempt(async () => {
			await exec(record, { sql, params: {} });
			return {};
		});
		if ('data' in result) return fail(result.status, { tableMessage: result.data.message });
		// 바뀐 테이블을 고른 채로 다시 연다. 지웠으면 첫 테이블을 보여 준다.
		const next = change.kind === 'dropTable' ? '' : change.kind === 'renameTable' ? change.to.trim() : change.table.trim();
		redirect(303, `/databases/${params.name}${next ? `?table=${encodeURIComponent(next)}` : ''}`);
	},
	restore: async ({ request, locals, params }) => {
		const record = find(locals.account!.id, params.name);
		const file = (await request.formData()).get('file');
		const result = await attempt(async () => {
			if (!(file instanceof File) || !file.size) throw new AppError(400, 'INVALID_BACKUP', '백업 파일을 고르세요.');
			await restoreDatabase(record, new Uint8Array(await file.arrayBuffer()));
			return { restored: true };
		});
		return result;
	},
	// 마이그레이션 직전 사본으로 되돌린다. 되돌리기 전 내용은 복원과 같이 .before-restore로 남는다.
	revert: async ({ locals, params }) => {
		const record = find(locals.account!.id, params.name);
		return attempt(async () => {
			const copy = Bun.file(beforeMigratePath(record));
			if (!(await copy.exists())) throw new AppError(404, 'NOT_FOUND', '되돌릴 사본이 없습니다.');
			await restoreDatabase(record, await copy.bytes());
			return { reverted: true };
		});
	},
	delete: async ({ request, locals, params }) => {
		const confirm = String((await request.formData()).get('confirm') ?? '');
		const result = await attempt(async () => {
			if (confirm !== params.name) throw new AppError(400, 'CONFIRM_MISMATCH', '데이터베이스 이름이 달라 삭제하지 않았습니다.');
			await deleteDatabase(locals.account!.id, params.name);
			return {};
		});
		if ('status' in result) return result;
		redirect(303, '/databases');
	}
};
