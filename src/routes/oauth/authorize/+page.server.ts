import { redirect } from '@sveltejs/kit';
import { AppError } from '#lib/server/errors.ts';
import { readAuthorization } from '#lib/server/oauth/authorize.ts';
import { isLoopback } from '#lib/server/oauth/clients.ts';
import { issueCode } from '#lib/server/oauth/index.ts';

async function read(url: URL, account: { id: number; name: string }) {
	try {
		return await readAuthorization(url, account);
	} catch (error) {
		if (error instanceof AppError) return { ok: false as const, location: null as string | null, message: error.message };
		throw error;
	}
}

export const load = async ({ url, locals }) => {
	const request = await read(url, locals.account!);
	if (!request.ok) {
		if (request.location) redirect(303, request.location, { external: true });
		return { request: null, message: request.message };
	}
	const target = new URL(request.redirectUri);
	return {
		message: null,
		request: {
			client: request.client.name,
			// https 주소로 신원을 밝힌 앱은 그 도메인을 함께 보여 준다.
			publisher: request.client.id.startsWith('https://') ? new URL(request.client.id).host : null,
			returnTo: target.host || target.protocol,
			local: isLoopback(request.redirectUri),
			database: request.database.name,
			wantsWrite: request.wantsWrite
		}
	};
};

export const actions = {
	default: async ({ request, url, locals }) => {
		const form = await request.formData();
		const authorization = await read(url, locals.account!);
		if (!authorization.ok) {
			if (authorization.location) redirect(303, authorization.location, { external: true });
			return { message: authorization.message };
		}
		if (form.get('decision') !== 'allow')
			redirect(303, authorization.back({ error: 'access_denied' }), { external: true });
		const code = issueCode({
			databaseId: authorization.database.id,
			clientId: authorization.client.id,
			clientName: authorization.client.name,
			redirectUri: authorization.redirectUri,
			codeChallenge: authorization.codeChallenge,
			permission: form.get('permission') === 'rw' ? 'rw' : 'ro'
		});
		redirect(303, authorization.back({ code }), { external: true });
	}
};
