import { verifyLogin } from '#lib/server/auth/index.ts';
import { respond, setChallengeCookie, takeChallengeCookie } from '#lib/server/auth/passkey-http.ts';
import { register, registrationOptions } from '#lib/server/auth/passkeys.ts';
import { AppError } from '#lib/server/errors.ts';

export const POST = ({ request, cookies, url, locals, getClientAddress }) =>
	respond(async () => {
		const account = locals.account!;
		const { password, response, name } = await request.json().catch(() => ({}));
		if (!response) {
			// 열려 있는 화면을 누가 가져가도 자기 패스키를 심지 못하게 비밀번호를 다시 확인한다.
			await verifyLogin(account.name, String(password ?? ''), getClientAddress()).catch((error) => {
				// 여기서는 비밀번호만 묻는다.
				if (error instanceof AppError && error.code === 'LOGIN_FAILED')
					throw new AppError(401, error.code, '비밀번호가 맞지 않습니다.');
				throw error;
			});
			const { options, token } = await registrationOptions(account, url);
			setChallengeCookie(cookies, token, url);
			return { options };
		}
		await register(account, url, takeChallengeCookie(cookies), response, String(name ?? ''));
		return { registered: true };
	});
