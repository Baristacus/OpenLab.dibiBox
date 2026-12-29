import { AppError } from '../errors.ts';
import { registerClient } from './clients.ts';
import { exchangeCode, refreshTokens, resourceUrl } from './index.ts';

const json = (body: unknown, status = 200) =>
	Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

const metadataPath = /^\/\.well-known\/oauth-protected-resource\/api\/([a-z0-9_-]+)\/([a-z0-9_-]+)\/mcp$/i;

/** 401 응답에 실어, OAuth를 쓰는 앱이 로그인 절차를 찾게 한다. */
export function challenge(url: URL, { account, database }: { account: string; database: string }, sentToken: boolean) {
	const metadata = `${url.origin}/.well-known/oauth-protected-resource/api/${encodeURIComponent(account)}/${encodeURIComponent(database)}/mcp`;
	return `Bearer ${sentToken ? 'error="invalid_token", ' : ''}resource_metadata="${metadata}"`;
}

function serverMetadata(origin: string) {
	return {
		issuer: origin,
		authorization_endpoint: `${origin}/oauth/authorize`,
		token_endpoint: `${origin}/oauth/token`,
		registration_endpoint: `${origin}/oauth/register`,
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none'],
		scopes_supported: ['read', 'write'],
		client_id_metadata_document_supported: true,
		authorization_response_iss_parameter_supported: true
	};
}

async function body(request: Request) {
	const text = await request.text();
	if (text.length > 16 * 1024) throw new AppError(400, 'invalid_request', '요청이 너무 큽니다.');
	return text;
}

async function token(request: Request, origin: string) {
	const params = Object.fromEntries(new URLSearchParams(await body(request)));
	if (params.grant_type === 'authorization_code') return json(exchangeCode(params, origin));
	if (params.grant_type === 'refresh_token') return json(refreshTokens(params));
	throw new AppError(400, 'unsupported_grant_type', '지원하지 않는 grant_type입니다.');
}

async function register(request: Request) {
	let input: unknown;
	try {
		input = JSON.parse(await body(request));
	} catch (error) {
		if (error instanceof AppError) throw error;
		throw new AppError(400, 'invalid_client_metadata', '요청 본문이 올바른 JSON이 아닙니다.');
	}
	const client = registerClient(input);
	return json(
		{
			client_id: client.id,
			client_name: client.name,
			redirect_uris: client.redirectUris,
			grant_types: ['authorization_code', 'refresh_token'],
			response_types: ['code'],
			token_endpoint_auth_method: 'none'
		},
		201
	);
}

/** 브라우저 화면(/oauth/authorize)을 뺀 OAuth 주소를 처리한다. 해당 없으면 null. */
export async function handleOAuth(request: Request, url: URL): Promise<Response | null> {
	const { pathname, origin } = url;
	try {
		if (request.method === 'GET') {
			if (pathname === '/.well-known/oauth-authorization-server') return json(serverMetadata(origin));
			const found = metadataPath.exec(pathname);
			if (found)
				return json({
					resource: resourceUrl(origin, found[1], found[2]),
					authorization_servers: [origin],
					bearer_methods_supported: ['header'],
					scopes_supported: ['read', 'write']
				});
		}
		if (request.method === 'POST') {
			if (pathname === '/oauth/token') return await token(request, origin);
			if (pathname === '/oauth/register') return await register(request);
		}
		return null;
	} catch (error) {
		if (error instanceof AppError) return json({ error: error.code, error_description: error.message }, error.status);
		console.error(error);
		return json({ error: 'server_error' }, 500);
	}
}
