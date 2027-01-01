import { argon2Sync, createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

export const PREFIX = 'dbxe1:';

/** AES-256-GCM. aad는 암호문을 만든 자리(테이블, 열, 행)를 묶어, 다른 자리로 옮기면 풀리지 않게 한다. */
export function seal(key: Uint8Array, plain: Uint8Array, aad: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(aad));
	const body = Buffer.concat([cipher.update(plain), cipher.final()]);
	return PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
}

export function open(key: Uint8Array, sealed: string, aad: string): Buffer {
	const raw = Buffer.from(sealed.slice(PREFIX.length), 'base64');
	const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 })
		.setAAD(Buffer.from(aad))
		.setAuthTag(raw.subarray(-16));
	return Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]);
}

/** 사람이 정한 비밀번호용. 느린 Argon2id를 쓴다. */
export const passwordKey = (password: string, salt: Uint8Array) =>
	argon2Sync('argon2id', {
		message: password.normalize('NFC'),
		nonce: salt,
		parallelism: 1,
		tagLength: 32,
		memory: 65_536,
		passes: 2
	});

/** 무작위 32바이트 열쇠(API 키, 복구키)용. 추측할 수 없어 느린 함수가 필요 없다. */
export const secretKey = (secret: Uint8Array, salt: Uint8Array) =>
	Buffer.from(hkdfSync('sha256', secret, salt, 'dibibox-wrap', 32));

export const lookupHash = (dbSecret: Uint8Array, value: string) =>
	createHmac('sha256', dbSecret).update(value).digest('hex');
