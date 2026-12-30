import { error } from '@sveltejs/kit';
import { backupPath } from '#lib/server/backup.ts';
import { AppError } from '#lib/server/errors.ts';

/** 백업 파일 내려받기. 로그인한 관리 화면에서만 열린다. */
export const GET = ({ params }) => {
	try {
		const file = Bun.file(backupPath(params.name));
		return new Response(file.stream(), {
			headers: {
				'content-type': 'application/gzip',
				'content-length': String(file.size),
				'content-disposition': `attachment; filename="${params.name}"`,
				'cache-control': 'no-store'
			}
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
