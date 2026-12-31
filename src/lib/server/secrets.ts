import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './db/system.ts';

/*
 * 다시 써야 하는 비밀값(외부 서비스의 토큰, 다시 보여 줄 키)은 해시 대신 암호화해 저장한다.
 * 키는 데이터 폴더의 secret.key에 따로 두어, system.db 파일만 새어 나가면 풀 수 없게 한다.
 */
function key() {
	const path = join(dataDir(), 'secret.key');
	try {
		writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
	}
	return readFileSync(path);
}

export function seal(text: string) {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', key(), iv);
	const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function unseal(sealed: string) {
	const data = Buffer.from(sealed, 'base64');
	const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
	decipher.setAuthTag(data.subarray(12, 28));
	return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
