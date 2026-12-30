import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeSystemDb, systemDb } from '../db/system.ts';
import {
	listPasskeys,
	loginOptions,
	register,
	registrationOptions,
	removePasskey,
	supportsPasskey,
	verifyPasskeyLogin
} from './passkeys.ts';

const dir = mkdtempSync(join(tmpdir(), 'dibibox-passkey-'));
const previous = process.env.DIBIBOX_DATA_DIR;
const url = new URL('http://localhost:30100/');
const account = { id: '1', name: 'tester' };

beforeAll(() => {
	process.env.DIBIBOX_DATA_DIR = dir;
	systemDb().run("INSERT INTO accounts (id, name, password_hash, created_at) VALUES ('1', 'tester', 'x', 0)");
});
afterAll(() => {
	process.env.DIBIBOX_DATA_DIR = previous;
	closeSystemDb();
	rmSync(dir, { recursive: true, force: true });
});

// 시험용 인증기: 키 쌍을 만들고 브라우저가 돌려주는 것과 같은 모양의 응답을 만든다.
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const credentialId = randomBytes(32);
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();

type Value = number | string | Buffer | Map<Value, Value>;
function cbor(value: Value): Buffer {
	const head = (major: number, n: number) =>
		n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
	if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
	if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
	if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
	return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

const clientData = (type: string, challenge: string, origin: string) =>
	Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
const authData = (flags: number, counter: number, extra = Buffer.alloc(0)) => {
	const count = Buffer.alloc(4);
	count.writeUInt32BE(counter);
	return Buffer.concat([sha256(url.hostname), Buffer.from([flags]), count, extra]);
};

function attestation(challenge: string, origin = url.origin) {
	const jwk = publicKey.export({ format: 'jwk' });
	const cose = new Map<Value, Value>([
		[1, 2], [3, -7], [-1, 1],
		[-2, Buffer.from(jwk.x!, 'base64url')],
		[-3, Buffer.from(jwk.y!, 'base64url')]
	]);
	const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, credentialId.length]), credentialId, cbor(cose)]);
	const object = cbor(new Map<Value, Value>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData(0x45, 0, attested)]]));
	const id = credentialId.toString('base64url');
	return {
		id,
		rawId: id,
		type: 'public-key' as const,
		clientExtensionResults: {},
		response: {
			clientDataJSON: clientData('webauthn.create', challenge, origin).toString('base64url'),
			attestationObject: object.toString('base64url'),
			transports: ['internal' as const]
		}
	};
}

function assertion(challenge: string, { origin = url.origin, flags = 0x05, counter = 1 } = {}) {
	const client = clientData('webauthn.get', challenge, origin);
	const data = authData(flags, counter);
	const id = credentialId.toString('base64url');
	return {
		id,
		rawId: id,
		type: 'public-key' as const,
		clientExtensionResults: {},
		response: {
			clientDataJSON: client.toString('base64url'),
			authenticatorData: data.toString('base64url'),
			signature: sign('sha256', Buffer.concat([data, sha256(client)]), privateKey).toString('base64url')
		}
	};
}

describe('passkeys', () => {
	test('only domains and localhost are supported', () => {
		for (const [address, expected] of [
			['https://db.example.com', true],
			['http://localhost:30100', true],
			['http://127.0.0.1:30100', false],
			['https://192.168.0.2', false],
			['https://[::1]', false],
			['http://db.example.com', false]
		] as const)
			expect([address, supportsPasskey(new URL(address))]).toEqual([address, expected]);
	});

	test('register, then log in', async () => {
		const start = await registrationOptions(account, url);
		await register(account, url, start.token, attestation(start.options.challenge), ' 노트북 ');
		expect(listPasskeys('1').map((k) => k.name)).toEqual(['노트북']);

		const login = await loginOptions(url);
		expect(await verifyPasskeyLogin(url, login.token, assertion(login.options.challenge))).toEqual(account);
		expect(listPasskeys('1')[0].last_used_at).not.toBeNull();
	});

	test('bad responses are refused', async () => {
		const attempt = async (change: { origin?: string; flags?: number; counter?: number }) => {
			const login = await loginOptions(url);
			return verifyPasskeyLogin(url, login.token, assertion(login.options.challenge, { counter: 2, ...change }));
		};
		await expect(attempt({ origin: 'https://evil.example' })).rejects.toThrow();
		// 지문이나 PIN 확인(UV)을 하지 않은 응답
		await expect(attempt({ flags: 0x01 })).rejects.toThrow();
		// 서명 횟수가 뒤로 가면 복제된 키로 본다.
		await expect(attempt({ counter: 1 })).rejects.toThrow();

		const login = await loginOptions(url);
		const response = assertion(login.options.challenge, { counter: 3 });
		await verifyPasskeyLogin(url, login.token, response);
		// 같은 요청 값은 다시 쓸 수 없다.
		await expect(verifyPasskeyLogin(url, login.token, response)).rejects.toThrow('시간이 지났습니다');
		// 등록용 값으로는 로그인할 수 없다.
		const start = await registrationOptions(account, url);
		await expect(verifyPasskeyLogin(url, start.token, assertion(start.options.challenge))).rejects.toThrow();
	});

	test('a removed passkey no longer works', async () => {
		removePasskey('1', listPasskeys('1')[0].id);
		const login = await loginOptions(url);
		await expect(verifyPasskeyLogin(url, login.token, assertion(login.options.challenge, { counter: 9 }))).rejects.toThrow();
	});
});
