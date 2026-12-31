import { error } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { getDatabase } from '#lib/server/db/databases.ts';
import { schemaSql } from '#lib/server/db/engine.ts';

export const GET = async ({ locals, params }) => {
	try {
		const record = getDatabase(locals.account!.id, params.name);
		return new Response(await schemaSql(record), {
			headers: {
				'content-type': 'application/sql; charset=utf-8',
				'content-disposition': `attachment; filename="${record.name}-schema.sql"`,
				'cache-control': 'no-store'
			}
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
