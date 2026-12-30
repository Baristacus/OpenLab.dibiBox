import { error } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { openFile } from '#lib/server/storage/files.ts';
import { resolveBucket } from '#lib/server/storage/index.ts';

/** 비공개 버킷의 파일도 로그인한 화면에서는 열어 본다. */
export const GET = async ({ locals, params, url }) => {
	try {
		const id = await resolveBucket(locals.account!.id, params.name);
		const { path, type } = openFile(locals.account!.id, id, url.searchParams.get('key') ?? '');
		// 올린 파일이 관리 화면 주소에서 실행되지 않게 격리한다.
		return new Response(Bun.file(path), {
			headers: { 'content-type': type, 'content-security-policy': 'sandbox', 'cache-control': 'no-store' }
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
