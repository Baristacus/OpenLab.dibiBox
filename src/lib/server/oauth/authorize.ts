import { AppError } from '../errors.ts';
import { getDatabase } from '../db/databases.ts';
import { getClient, matchesRedirect } from './clients.ts';
import { resourceUrl } from './index.ts';

/** 허용 화면으로 온 요청. 되돌려 보낼 곳을 믿을 수 없으면 여기서 오류를 던진다. */
export async function readAuthorization(url: URL, account: { id: string; name: string }, load?: (id: string) => Promise<unknown>) {
	const q = url.searchParams;
	const clientId = q.get('client_id') ?? '';
	const redirectUri = q.get('redirect_uri') ?? '';
	const client = await getClient(clientId, load);
	if (!matchesRedirect(client.redirectUris, redirectUri))
		throw new AppError(400, 'invalid_request', 'redirect_uri가 앱에 등록된 주소와 다릅니다.');

	/** 결과를 앱으로 돌려보내는 주소. */
	const back = (values: Record<string, string>) => {
		const target = new URL(redirectUri);
		for (const [key, value] of Object.entries({ ...values, iss: url.origin })) target.searchParams.set(key, value);
		const state = q.get('state');
		if (state !== null) target.searchParams.set('state', state);
		return target.href;
	};
	const reject = (error: string, description: string) => ({
		ok: false as const,
		location: back({ error, error_description: description }),
		message: description
	});

	if (q.get('response_type') !== 'code') return reject('unsupported_response_type', 'response_type은 code만 씁니다.');
	const codeChallenge = q.get('code_challenge') ?? '';
	if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge))
		return reject('invalid_request', 'PKCE(S256)가 필요합니다.');

	const resource = q.get('resource') ?? '';
	const name = resource.split('/').at(-2) ?? '';
	if (resource !== resourceUrl(url.origin, account.name, name))
		return reject('invalid_target', 'resource가 이 계정의 MCP 주소가 아닙니다.');
	let database;
	try {
		database = getDatabase(account.id, name);
	} catch (error) {
		if (!(error instanceof AppError)) throw error;
		return reject('invalid_target', error.message);
	}
	if (database.kind === 'vault')
		return reject('invalid_target', '암호 DB는 OAuth 로그인 대신 MCP용 키로 연결합니다.');
	const scopes = (q.get('scope') ?? '').split(' ');
	return {
		ok: true as const,
		client,
		database,
		redirectUri,
		codeChallenge,
		wantsWrite: scopes.includes('write'),
		back
	};
}
