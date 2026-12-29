import { redirect } from '@sveltejs/kit';
import { createFirstAccount, hasAccount, startSession, verifyLogin } from '#lib/server/auth/index.ts';
import { attempt } from '#lib/server/auth/form.ts';

// 로그인 뒤에는 관리 화면이나, 로그인하러 오기 전의 OAuth 허용 화면으로만 보낸다.
const destination = (url: URL) => {
	const next = url.searchParams.get('next');
	return next?.startsWith('/oauth/authorize?') ? next : '/databases';
};

export const load = ({ locals, url }) => {
	if (locals.account) redirect(303, destination(url));
	return { setup: !hasAccount() };
};

export const actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const password = String(form.get('password') ?? '');
		const result = await attempt(async () => {
			if (!hasAccount()) {
				if (password !== String(form.get('confirm') ?? ''))
					return { message: '비밀번호 확인이 다릅니다.', account: null };
				return { message: '', account: await createFirstAccount(name, password) };
			}
			return { message: '', account: await verifyLogin(name, password, getClientAddress()) };
		});
		if ('status' in result) return result;
		if (!result.account) return { message: result.message };
		startSession(cookies, result.account.id, url.protocol === 'https:');
		redirect(303, destination(url));
	}
};
