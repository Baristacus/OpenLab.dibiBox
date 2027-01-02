/**
 * 파일을 무작위 열쇠로 암호화하고 푸는 도우미. 다른 라이브러리 없이 WebCrypto만 씁니다.
 * 암호화한 파일은 파일 저장소에, 돌려받은 열쇠는 암호 DB에 저장합니다.
 *
 * 형식: 'dbxf' + 버전 1바이트 뒤에 평문 64KB 단위의 AES-256-GCM 조각이 이어집니다.
 * nonce는 조각 번호와 마지막 조각 표시라서, 조각의 순서를 바꾸거나 뒤를 자르면 풀리지 않습니다.
 */

const CHUNK = 64 * 1024;
const TAG = 16;
const HEADER = new Uint8Array([0x64, 0x62, 0x78, 0x66, 1]); // 'dbxf', 1

type Bytes = Uint8Array<ArrayBuffer>;

/** 암호화한 뒤의 크기. 업로드에 Content-Length가 필요할 때 씁니다. */
export function encryptedSize(size: number) {
	return HEADER.length + size + TAG * Math.max(1, Math.ceil(size / CHUNK));
}

/** 큰 파일용. 읽으면서 암호화합니다. key는 파일마다 새로 만들어집니다. */
export function createEncryptor(): { key: string; stream: TransformStream<Uint8Array, Bytes> } {
	const raw = crypto.getRandomValues(new Uint8Array(32));
	const aes = importKey(raw);
	let index = 0;
	const seal = async (data: Bytes, last: boolean) =>
		new Uint8Array(await crypto.subtle.encrypt(gcm(index++, last), await aes, data));
	return {
		key: toBase64(raw),
		stream: chunked(CHUNK, {
			start: (out) => out.enqueue(HEADER.slice()),
			chunk: async (data, last, out) => out.enqueue(await seal(data, last))
		})
	};
}

/**
 * 큰 파일용. 조각마다 확인하며 풉니다.
 * 잘린 파일은 끝에 가서야 알 수 있으므로, 흐름이 오류 없이 끝나기 전의 결과는 완성된 파일로 쓰지 마세요.
 */
export function createDecryptor(key: string): TransformStream<Uint8Array, Bytes> {
	const aes = importKey(fromBase64(key));
	aes.catch(() => {});
	let index = 0;
	return chunked(CHUNK + TAG, {
		header: (head) => {
			if (!HEADER.every((byte, i) => head[i] === byte)) throw broken();
		},
		chunk: async (data, last, out) => {
			const opened = await crypto.subtle.decrypt(gcm(index++, last), await aes, data).catch(() => {
				throw broken();
			});
			out.enqueue(new Uint8Array(opened));
		}
	});
}

/** 파일 하나를 암호화합니다. 돌려준 key를 잃으면 파일을 풀 수 없습니다. */
export async function encrypt(file: Blob | Bytes): Promise<{ key: string; data: Blob }> {
	const { key, stream } = createEncryptor();
	return { key, data: await through(file, stream) };
}

/** 암호화한 파일을 풉니다. 열쇠가 다르거나 파일이 바뀌었거나 잘렸으면 오류를 던집니다. */
export async function decrypt(data: Blob | Bytes, key: string): Promise<Blob> {
	return through(data, createDecryptor(key));
}

function through(data: Blob | Bytes, stream: TransformStream<Uint8Array, Bytes>) {
	const source = data instanceof Blob ? data : new Blob([data]);
	return new Response(source.stream().pipeThrough(stream)).blob();
}

type Out = TransformStreamDefaultController<Bytes>;

/** 입력을 size 바이트씩 잘라 넘깁니다. 마지막 조각은 입력이 끝난 뒤에 last로 넘깁니다. */
function chunked(
	size: number,
	on: {
		start?: (out: Out) => void;
		header?: (head: Bytes) => void;
		chunk: (data: Bytes, last: boolean, out: Out) => Promise<void>;
	}
) {
	let rest: Bytes = new Uint8Array(0);
	let head = on.header ? HEADER.length : 0;
	return new TransformStream<Uint8Array, Bytes>({
		start: on.start,
		async transform(input, out) {
			const joined = new Uint8Array(rest.length + input.length);
			joined.set(rest);
			joined.set(input, rest.length);
			let at = 0;
			if (head && joined.length >= head) {
				on.header!(joined.subarray(0, head));
				at = head;
				head = 0;
			}
			// 남은 것이 size보다 많아야 이 조각이 마지막이 아니라고 말할 수 있다.
			for (; !head && joined.length - at > size; at += size) await on.chunk(joined.subarray(at, at + size), false, out);
			rest = joined.slice(at);
		},
		async flush(out) {
			if (head) throw broken();
			await on.chunk(rest, true, out);
		}
	});
}

function gcm(index: number, last: boolean) {
	const iv = new Uint8Array(12);
	new DataView(iv.buffer).setUint32(7, index);
	iv[11] = last ? 1 : 0;
	return { name: 'AES-GCM', iv, additionalData: HEADER };
}

function importKey(raw: Bytes) {
	if (raw.length !== 32) throw broken();
	return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function broken() {
	return new Error('파일을 풀 수 없습니다. 열쇠가 다르거나 파일이 손상되었습니다.');
}

function toBase64(bytes: Bytes) {
	return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Bytes {
	try {
		return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
	} catch {
		throw broken();
	}
}
