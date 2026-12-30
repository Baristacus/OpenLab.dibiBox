import { error, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { deleteDatabase, getDatabase, restoreDatabase } from '#lib/server/db/databases.ts';
import { exec, query, schema } from '#lib/server/db/engine.ts';
import { issueKey, listKeys, reissueKey, revokeKey, type Permission } from '#lib/server/keys/index.ts';
import { bodyLimit } from '#lib/server/limit.ts';
import { listGrants, revokeGrant } from '#lib/server/oauth/index.ts';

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
	const { tables } = await schema(record);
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
		tables: tables.map((t) => ({ name: t.name, type: t.type, sql: t.sql })),
		selected: selected?.name ?? null,
		page,
		view,
		maxUpload: bodyLimit(),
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
