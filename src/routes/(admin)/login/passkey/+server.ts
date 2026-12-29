import { destination } from '#lib/server/auth/destination.ts';
import { startSession } from '#lib/server/auth/index.ts';
import { respond, setChallengeCookie, takeChallengeCookie } from '#lib/server/auth/passkey-http.ts';
import { loginOptions, verifyPasskeyLogin } from '#lib/server/auth/passkeys.ts';

export const POST = ({ request, cookies, url }) =>
	respond(async () => {
		const { response } = await request.json().catch(() => ({}));
		if (!response) {
			const { options, token } = await loginOptions(url);
			setChallengeCookie(cookies, token, url);
			return { options };
		}
		const account = await verifyPasskeyLogin(url, takeChallengeCookie(cookies), response);
		startSession(cookies, account.id, url.protocol === 'https:');
		return { location: destination(url) };
	});
