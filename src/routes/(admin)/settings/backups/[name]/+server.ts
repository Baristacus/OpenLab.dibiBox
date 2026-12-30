import { error } from '@sveltejs/kit';
import { backupPath, takeDownload } from '#lib/server/backup.ts';
import { AppError } from '#lib/server/errors.ts';

/** 백업 파일 내려받기. 로그인한 관리 화면에서, 비밀번호를 확인하고 받은 표가 있어야 열린다. */
export const GET = ({ params, url }) => {
	if (!takeDownload(params.name, url.searchParams.get('ticket') ?? ''))
		error(403, '설정의 백업에서 비밀번호를 확인하고 내려받으세요.');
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
