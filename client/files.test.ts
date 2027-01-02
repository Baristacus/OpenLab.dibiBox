import { describe, expect, test } from 'bun:test';
import { createDecryptor, createEncryptor, decrypt, encrypt, encryptedSize } from './files.ts';

const CHUNK = 64 * 1024;
const sample = (size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + (i >> 8)) & 255);
const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

describe('파일 암호화', () => {
	test.each([0, 1, CHUNK - 1, CHUNK, CHUNK + 1, CHUNK * 3, CHUNK * 3 + 100])('%d바이트를 되돌린다', async (size) => {
		const plain = sample(size);
		const { key, data } = await encrypt(plain);
		expect(data.size).toBe(encryptedSize(size));
		expect(same(await bytes(await decrypt(data, key)), plain)).toBe(true);
	});

	test('잘게 나뉘어 들어와도 같다', async () => {
		const pieces = (all: Uint8Array, step: number) =>
			new ReadableStream<Uint8Array>({
				start(out) {
					for (let i = 0; i < all.length; i += step) out.enqueue(all.slice(i, i + step));
					out.close();
				}
			});
		const plain = sample(CHUNK * 2 + 5);
		const { key, stream } = createEncryptor();
		const sealed = await bytes(await new Response(pieces(plain, 3000).pipeThrough(stream)).blob());
		const opened = await new Response(pieces(sealed, 3).pipeThrough(createDecryptor(key))).blob();
		expect(same(await bytes(opened), plain)).toBe(true);
	});

	test('열쇠는 파일마다 다르고 평문은 남지 않는다', async () => {
		const text = new TextEncoder().encode('비밀-첨부-내용');
		const [a, b] = [await encrypt(text), await encrypt(text)];
		expect(a.key).not.toBe(b.key);
		expect((await a.data.text()).includes('비밀-첨부-내용')).toBe(false);
		await expect(decrypt(a.data, b.key)).rejects.toThrow('파일을 풀 수 없습니다');
	});

	test('바꾸거나 자르거나 순서를 바꾼 파일은 풀지 않는다', async () => {
		const { key, data } = await encrypt(sample(CHUNK * 2 + 10));
		const sealed = await bytes(data);
		const size = CHUNK + 16;
		const flipped = sealed.slice();
		flipped[100] ^= 1;
		const swapped = sealed.slice();
		swapped.set(sealed.subarray(5 + size, 5 + size * 2), 5);
		swapped.set(sealed.subarray(5, 5 + size), 5 + size);
		const version = sealed.slice();
		version[4] = 2;
		for (const bad of [
			flipped,
			swapped,
			version,
			sealed.slice(0, 5 + size * 2), // 조각 경계에서 자름
			sealed.slice(0, sealed.length - 1),
			new Uint8Array([...sealed, 0]),
			sealed.slice(0, 5),
			sealed.slice(0, 3)
		])
			await expect(decrypt(bad, key)).rejects.toThrow('파일을 풀 수 없습니다');
		for (const badKey of ['', 'abc', '!!!']) await expect(decrypt(data, badKey)).rejects.toThrow('파일을 풀 수 없습니다');
	});
});
