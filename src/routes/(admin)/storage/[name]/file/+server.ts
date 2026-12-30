import { error, json } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { openFile, takenNames } from '#lib/server/storage/files.ts';
import { resolveBucket } from '#lib/server/storage/index.ts';

/** 저장하거나 받을 때 원래 파일 이름(폴더를 뺀 끝부분)을 쓰게 한다. */
function disposition(key: string, download: boolean) {
	const name = encodeURIComponent(key.split('/').at(-1) ?? '').replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
	return `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`;
}

/** 비공개 버킷의 파일도 로그인한 화면에서는 열어 본다. ?download가 있으면 내려받는다. */
export const GET = async ({ locals, params, url }) => {
	try {
		const id = await resolveBucket(locals.account!.id, params.name);
		const key = url.searchParams.get('key') ?? '';
		const { body, type } = await openFile(locals.account!.id, id, key);
		// 올린 파일이 관리 화면 주소에서 실행되지 않게 격리한다.
		return new Response(body, {
			headers: {
				'content-type': type,
				'content-disposition': disposition(key, url.searchParams.has('download')),
				'content-security-policy': 'sandbox',
				'cache-control': 'no-store'
			}
		});
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};

/**
 * 올리기 전에 같은 이름의 파일이 있는지 묻는다. 없는 것이 보통이라, 브라우저 콘솔에 오류로 남는 404 대신
 * 있는 이름의 목록을 돌려준다.
 */
export const POST = async ({ locals, params, request }) => {
	try {
		const { keys } = (await request.json()) as { keys?: unknown };
		if (!Array.isArray(keys) || keys.length > 1000 || !keys.every((key) => typeof key === 'string'))
			error(400, '파일 이름 목록이 필요합니다.');
		const id = await resolveBucket(locals.account!.id, params.name);
		return json({ taken: await takenNames(locals.account!.id, id, keys as string[]) });
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};
