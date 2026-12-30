import { error } from '@sveltejs/kit';
import { databaseSpec, docsPage } from '#lib/server/api/spec.ts';
import { getDatabase } from '#lib/server/db/databases.ts';
import { schema } from '#lib/server/db/engine.ts';
import { AppError } from '#lib/server/errors.ts';

/** 테이블 구조가 드러나므로 로그인한 관리 화면에서만 연다. */
export const GET = async ({ locals, params, url }) => {
	try {
		const record = getDatabase(locals.account!.id, params.name);
		const { tables } = await schema(record);
		return new Response(docsPage(databaseSpec(url.origin, locals.account!.name, record.name, tables)), {
			headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
