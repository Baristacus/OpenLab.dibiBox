import { error } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { getDatabase } from '#lib/server/db/databases.ts';
import { skillFile } from '#lib/server/mcp/guide.ts';

export const GET = ({ locals, params, url }) => {
	try {
		const record = getDatabase(locals.account!.id, params.name);
		return new Response(skillFile(url.origin, locals.account!.name, record.name), {
			headers: {
				'content-type': 'text/markdown; charset=utf-8',
				'content-disposition': 'attachment; filename="SKILL.md"'
			}
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
