import { error } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { fileExists, openFile } from '#lib/server/storage/files.ts';
import { resolveBucket } from '#lib/server/storage/index.ts';

/** 비공개 버킷의 파일도 로그인한 화면에서는 열어 본다. */
export const GET = async ({ locals, params, url }) => {
	try {
		const id = await resolveBucket(locals.account!.id, params.name);
		const { body, type } = await openFile(locals.account!.id, id, url.searchParams.get('key') ?? '');
		// 올린 파일이 관리 화면 주소에서 실행되지 않게 격리한다.
		return new Response(body, {
			headers: { 'content-type': type, 'content-security-policy': 'sandbox', 'cache-control': 'no-store' }
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};

/** 올리기 전에 같은 이름의 파일이 있는지 묻는다. 있으면 200, 없으면 404다. */
export const HEAD = async ({ locals, params, url }) => {
	try {
		const id = await resolveBucket(locals.account!.id, params.name);
		const found = await fileExists(locals.account!.id, id, url.searchParams.get('key') ?? '');
		return new Response(null, { status: found ? 200 : 404 });
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
