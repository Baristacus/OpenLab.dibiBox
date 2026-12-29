import { error } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { backupDatabase, getDatabase } from '#lib/server/db/databases.ts';

export const GET = ({ locals, params }) => {
	try {
		const record = getDatabase(locals.account!.id, params.name);
		const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
		return new Response(backupDatabase(record), {
			headers: {
				'content-type': 'application/vnd.sqlite3',
				'content-disposition': `attachment; filename="${record.name}-${stamp}.db"`,
				'cache-control': 'no-store'
			}
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
