import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { isIP } from 'node:net';
import { AppError } from '../errors.ts';
import { newId, systemDb } from '../db/system.ts';
import { randomToken } from '../keys/index.ts';
import type { Account } from './index.ts';

const CHALLENGE_MS = 5 * 60 * 1000;

export interface Passkey {
	id: string;
	name: string;
	created_at: number;
	last_used_at: number | null;
}

/** 패스키는 도메인 이름이나 localhost에서만 되고, IP 주소로는 쓸 수 없다. */
export function supportsPasskey(url: URL) {
	const host = url.hostname.replace(/^\[|\]$/g, '');
	return !isIP(host) && (url.protocol === 'https:' || host === 'localhost' || host.endsWith('.localhost'));
}

function assertSupported(url: URL) {
	if (!supportsPasskey(url))
		throw new AppError(400, 'PASSKEY_UNSUPPORTED', '패스키는 HTTPS 도메인이나 localhost 주소에서만 쓸 수 있습니다.');
}

// 한 번 쓰고 버리는 값이라 메모리에 둔다. 서버를 다시 켜면 처음부터 다시 하면 된다.
const challenges = new Map<string, { challenge: string; accountId: string | null; expires: number }>();

function remember(challenge: string, accountId: string | null) {
	const now = Date.now();
	for (const [key, value] of challenges) if (value.expires < now) challenges.delete(key);
	// 로그인 전에도 만들 수 있으므로 개수를 막는다. 넘으면 가장 오래된 것부터 버린다.
	while (challenges.size >= 200) challenges.delete(challenges.keys().next().value!);
	const token = randomToken();
	challenges.set(token, { challenge, accountId, expires: now + CHALLENGE_MS });
	return token;
}

function consume(token: string | undefined, accountId: string | null) {
	const entry = challenges.get(token ?? '');
	challenges.delete(token ?? '');
	if (!entry || entry.expires < Date.now() || entry.accountId !== accountId)
		throw new AppError(400, 'PASSKEY_EXPIRED', '시간이 지났습니다. 다시 시도하세요.');
	return entry.challenge;
}

export function listPasskeys(accountId: string) {
	return systemDb()
		.query('SELECT id, name, created_at, last_used_at FROM passkeys WHERE account_id = $accountId ORDER BY id DESC')
		.all({ accountId }) as Passkey[];
}

export const hasPasskey = () => systemDb().query('SELECT 1 FROM passkeys LIMIT 1').get() !== null;

export function removePasskey(accountId: string, id: string) {
	const row = systemDb()
		.query('DELETE FROM passkeys WHERE id = $id AND account_id = $accountId RETURNING id')
		.get({ id, accountId });
	if (!row) throw new AppError(404, 'PASSKEY_NOT_FOUND', '이미 삭제한 패스키입니다.');
}

export async function registrationOptions(account: Account, url: URL) {
	assertSupported(url);
	const existing = systemDb()
		.query('SELECT credential_id, transports FROM passkeys WHERE account_id = $id')
		.all({ id: account.id }) as { credential_id: string; transports: string }[];
	const options = await generateRegistrationOptions({
		rpName: 'dibiBox',
		rpID: url.hostname,
		userName: account.name,
		userID: new TextEncoder().encode(`dibibox-${account.id}`),
		excludeCredentials: existing.map((k) => ({ id: k.credential_id, transports: JSON.parse(k.transports) })),
		// 계정 이름을 적지 않고 로그인하려면 기기에 저장되는 키여야 하고, 지문이나 PIN 확인을 거친다.
		authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
	});
	return { options, token: remember(options.challenge, account.id) };
}

export async function register(
	account: Account,
	url: URL,
	token: string | undefined,
	response: RegistrationResponseJSON,
	name: string
) {
	assertSupported(url);
	const label = name.trim();
	if (!label || label.length > 60) throw new AppError(400, 'INVALID_LABEL', '패스키 이름은 1~60자로 입력합니다.');
	const expectedChallenge = consume(token, account.id);
	const failed = new AppError(400, 'PASSKEY_FAILED', '패스키를 확인하지 못했습니다.');
	const result = await verifyRegistrationResponse({
		response,
		expectedChallenge,
		expectedOrigin: url.origin,
		expectedRPID: url.hostname
	}).catch(() => null);
	if (!result?.verified) throw failed;
	const { credential } = result.registrationInfo;
	systemDb()
		.query(
			`INSERT INTO passkeys (id, account_id, credential_id, public_key, counter, transports, name, created_at)
			 VALUES ($id, $accountId, $credentialId, $publicKey, $counter, $transports, $name, $now)`
		)
		.run({
			id: newId(),
			accountId: account.id,
			credentialId: credential.id,
			publicKey: credential.publicKey,
			counter: credential.counter,
			transports: JSON.stringify(credential.transports ?? []),
			name: label,
			now: Date.now()
		});
}

export async function loginOptions(url: URL) {
	assertSupported(url);
	const options = await generateAuthenticationOptions({ rpID: url.hostname, userVerification: 'required' });
	return { options, token: remember(options.challenge, null) };
}

export async function verifyPasskeyLogin(
	url: URL,
	token: string | undefined,
	response: AuthenticationResponseJSON
): Promise<Account> {
	assertSupported(url);
	const expectedChallenge = consume(token, null);
	const failed = new AppError(401, 'PASSKEY_FAILED', '패스키로 로그인하지 못했습니다. 삭제한 패스키인지 확인하세요.');
	const row = systemDb()
		.query(
			`SELECT p.*, a.name AS account_name FROM passkeys p JOIN accounts a ON a.id = p.account_id
			 WHERE p.credential_id = $id`
		)
		.get({ id: String(response?.id) }) as
		| {
				id: string;
				account_id: string;
				account_name: string;
				credential_id: string;
				public_key: Uint8Array<ArrayBuffer>;
				counter: number;
				transports: string;
		  }
		| null;
	if (!row) throw failed;
	const result = await verifyAuthenticationResponse({
		response,
		expectedChallenge,
		expectedOrigin: url.origin,
		expectedRPID: url.hostname,
		credential: {
			id: row.credential_id,
			publicKey: new Uint8Array(row.public_key),
			counter: row.counter,
			transports: JSON.parse(row.transports)
		}
	}).catch(() => null);
	if (!result?.verified) throw failed;
	systemDb()
		.query('UPDATE passkeys SET counter = $counter, last_used_at = $now WHERE id = $id')
		.run({ counter: result.authenticationInfo.newCounter, now: Date.now(), id: row.id });
	return { id: row.account_id, name: row.account_name };
}
