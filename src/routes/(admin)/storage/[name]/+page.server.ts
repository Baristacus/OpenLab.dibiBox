import { error, redirect } from '@sveltejs/kit';
import { attempt } from '#lib/server/auth/form.ts';
import { AppError } from '#lib/server/errors.ts';
import { checkGarage, listFiles, removeFile, uploadFile } from '#lib/server/storage/files.ts';
import { diskSpace, maxUpload } from '#lib/server/storage/local.ts';
import { quotaInput } from '#lib/server/storage/quota.ts';
import { createKey, deleteBucket, getBucket, getConnection, removeKey, resolveBucket, setPublic, setQuotas } from '#lib/server/storage/index.ts';

/** 로컬 버킷의 S3 주소는 dibiBox 주소 그대로다. 리전은 아무 값이나 받는다. */
export const load = async ({ locals, params, url }) => {
	try {
		const bucket = await getBucket(locals.account!.id, await resolveBucket(locals.account!.id, params.name));
		const connection =
			bucket.storage === 'local' ? { s3_endpoint: url.origin, region: 'dibibox' } : getConnection(locals.account!.id)!;
		// Garage의 S3 주소에 접속하지 못해도 화면의 나머지는 보여 준다.
		const page = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1);
		const stored = await listFiles(locals.account!.id, bucket.id, page).then(
			(found) => ({ ...found, problem: '' }),
			(cause) => {
				if (!(cause instanceof AppError)) throw cause;
				return { files: [], more: false, page: 1, problem: cause.message };
			}
		);
		return {
			connection,
			bucket,
			publicBase: `${url.origin}/${locals.account!.name}/${bucket.name}/`,
			stored,
			maxUpload: maxUpload(),
			// Garage의 파일은 다른 서버에 있어 남은 공간을 알 수 없다.
			disk: bucket.storage === 'local' ? diskSpace() : null
		};
	} catch (cause) {
		if (cause instanceof AppError) error(cause.status, cause.message);
		throw cause;
	}
};

const idOf = (accountId: string, params: { name: string }) => resolveBucket(accountId, params.name);

export const actions = {
	issue: async ({ request, locals, params }) => {
		const form = await request.formData();
		return attempt(async () => ({
			key: await createKey(locals.account!.id, await idOf(locals.account!.id, params), String(form.get('name') ?? ''), form.get('permission') === 'rw')
		}));
	},
	revoke: async ({ request, locals, params }) => {
		const keyId = String((await request.formData()).get('id'));
		return attempt(async () => removeKey(locals.account!.id, await idOf(locals.account!.id, params), keyId));
	},
	quotas: async ({ request, locals, params }) => {
		const form = await request.formData();
		return attempt(async () => {
			await setQuotas(locals.account!.id, await idOf(locals.account!.id, params), {
				maxSize: quotaInput(form.get('maxSize'), 1024 ** 3),
				maxObjects: quotaInput(form.get('maxObjects'), 1)
			});
			return { saved: true };
		});
	},
	visibility: async ({ request, locals, params }) => {
		const open = (await request.formData()).get('public') === 'on';
		return attempt(async () => {
			setPublic(locals.account!.id, await idOf(locals.account!.id, params), open);
			return { visibility: open };
		});
	},
	upload: async ({ request, locals, params }) => {
		const form = await request.formData();
		const file = form.get('file');
		return attempt(async () => {
			if (!(file instanceof File) || !file.name) throw new AppError(400, 'INVALID_REQUEST', '올릴 파일을 고르세요.');
			const account = locals.account!.id;
			return { uploaded: await uploadFile(account, await idOf(account, params), String(form.get('folder') ?? ''), file) };
		});
	},
	remove: async ({ request, locals, params }) => {
		const key = String((await request.formData()).get('key') ?? '');
		return attempt(async () => {
			await removeFile(locals.account!.id, await idOf(locals.account!.id, params), key);
			return { removed: key };
		});
	},
	check: async ({ locals, params }) =>
		attempt(async () => ({ steps: await checkGarage(locals.account!.id, await idOf(locals.account!.id, params)) })),
	delete: async ({ request, locals, params }) => {
		const confirm = String((await request.formData()).get('confirm') ?? '');
		const result = await attempt(async () => {
			await deleteBucket(locals.account!.id, await idOf(locals.account!.id, params), confirm);
			return {};
		});
		if ('status' in result) return result;
		redirect(303, '/storage');
	}
};
