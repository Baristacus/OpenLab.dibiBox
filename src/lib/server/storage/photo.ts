/*
 * 사진(JPEG, PNG, HEIC, AVIF)과 동영상(MP4, MOV)의 촬영 위치를 지운다.
 * 파일 길이와 다른 정보의 위치가 바뀌지 않게 같은 자리를 비우기만 한다.
 */

/** EXIF 값 종류별 한 개의 바이트 수 */
const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const GPS_POINTER = 0x8825;

/** 앞부분(12바이트)으로 형식을 알아본다. 지울 수 없는 형식이면 null이다. */
export function mediaType(head: Uint8Array) {
	const text = Buffer.from(head.subarray(0, 12)).toString('latin1');
	if (text.startsWith('\xff\xd8')) return 'jpeg';
	if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
	const box = text.slice(4, 8);
	// HEIC와 AVIF는 동영상과 같은 상자 구조를 쓰고 이름표(brand)만 다르다.
	if (box === 'ftyp') return /^(hei[cxms]|hev[cx]|mif1|msf1|avi[fs])$/.test(text.slice(8, 12)) ? 'heif' : 'video';
	// 오래된 MOV는 ftyp 없이 시작한다.
	return ['moov', 'mdat', 'wide'].includes(box) ? 'video' : null;
}

/** data를 직접 고친다. */
export function removeLocation(data: Uint8Array) {
	const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	const type = mediaType(data);
	if (type === 'png') return cleanPng(file);
	if (type === 'jpeg') {
		// EXIF: APP1(FF E1), 길이 2바이트, "Exif\0\0", TIFF 순서다. 안에 붙은 다른 그림(미리 보기, HDR)의 것도 찾는다.
		for (let at = file.indexOf('Exif\0\0', 4, 'latin1'); at >= 0; at = file.indexOf('Exif\0\0', at + 6, 'latin1')) {
			if (file[at - 4] !== 0xff || file[at - 3] !== 0xe1) continue;
			clearGps(file.subarray(at + 6, at - 2 + file.readUInt16BE(at - 2)));
		}
	} else if (type === 'heif') {
		// EXIF가 놓이는 자리가 정해져 있지 않아 TIFF의 시작 표시를 찾는다. GPS 목록이 없으면 건드리지 않는다.
		for (const magic of ['II*\0', 'MM\0*'])
			for (let at = file.indexOf(magic, 0, 'latin1'); at >= 0; at = file.indexOf(magic, at + 4, 'latin1')) clearGps(file.subarray(at));
	} else if (type === 'video') cleanBoxes(file, 0);
	else return;
	// XMP에도 위치를 적는 앱이 있다.
	cleanXmp(file);
}

function cleanXmp(data: Buffer) {
	const text = data.toString('latin1');
	for (const match of text.matchAll(/exif:GPS\w+="[^"]*"|<exif:GPS(\w+)[\s>][\s\S]{0,2000}?<\/exif:GPS\1>/g))
		data.fill(' ', match.index, match.index + match[0].length, 'latin1');
}

/** PNG는 덩어리마다 검사값이 있어, 고친 덩어리는 다시 계산한다. */
function cleanPng(file: Buffer) {
	for (let at = 8; at + 12 <= file.length; ) {
		const length = file.readUInt32BE(at);
		const end = at + 8 + length;
		if (end + 4 > file.length) return;
		const type = file.toString('latin1', at + 4, at + 8);
		const body = file.subarray(at + 8, end);
		const keyword = body.toString('latin1', 0, Math.max(body.indexOf(0), 0));
		let changed = true;
		if (type === 'eXIf') clearGps(body);
		// 압축했거나 16진수로 적은 사진 정보는 그 자리에서 고칠 수 없어, 덩어리를 통째로 비운다.
		else if (keyword.startsWith('Raw profile type ') || (keyword === 'XML:com.adobe.xmp' && (type !== 'iTXt' || body[keyword.length + 1] !== 0))) {
			// 뜻 없는 덩어리 이름으로 바꿔 다른 프로그램이 읽지 않게 한다.
			file.write('dbBx', at + 4, 'latin1');
			body.fill(0);
		} else if (keyword === 'XML:com.adobe.xmp') cleanXmp(body);
		else changed = false;
		if (changed) file.writeUInt32BE(Bun.hash.crc32(file.subarray(at + 4, end)), end);
		at = end + 4;
	}
}

interface Box {
	type: string;
	/** 상자 전체에서 이름 4바이트가 있는 곳부터 */
	name: Buffer;
	body: Buffer;
}

function boxes(data: Buffer): Box[] {
	const found: Box[] = [];
	for (let at = 0; at + 8 <= data.length; ) {
		let size = data.readUInt32BE(at);
		let head = 8;
		if (size === 1 && at + 16 <= data.length) {
			size = Number(data.readBigUInt64BE(at + 8));
			head = 16;
		} else if (size === 0) size = data.length - at;
		if (size < head || at + size > data.length) break;
		found.push({ type: data.toString('latin1', at + 4, at + 8), name: data.subarray(at + 4, at + 8), body: data.subarray(at + head, at + size) });
		at += size;
	}
	return found;
}

/** 동영상의 위치는 moov 안의 사용자 정보(©xyz, loci)나 이름표 목록(meta)에 있다. */
function cleanBoxes(data: Buffer, depth: number) {
	for (const box of boxes(data)) {
		if (box.type === '\xa9xyz' || box.type === 'loci') {
			box.name.write('free', 'latin1');
			box.body.fill(0);
		} else if (box.type === 'meta') cleanMeta(box.body, depth);
		else if (depth < 4 && ['moov', 'trak', 'mdia', 'udta'].includes(box.type)) cleanBoxes(box.body, depth + 1);
	}
}

/** Apple 방식: keys에 이름이 있고, ilst에 그 순번의 값이 있다. */
function cleanMeta(body: Buffer, depth: number) {
	// MP4의 meta는 앞에 4바이트가 더 있고 MOV에는 없다.
	const children = boxes(body.toString('latin1', 4, 8) === 'hdlr' ? body : body.subarray(4));
	const keys = children.find((box) => box.type === 'keys')?.body;
	const located = new Set<number>();
	for (let at = 8, index = 1; keys && at + 8 <= keys.length; index++) {
		const size = keys.readUInt32BE(at);
		if (size < 8 || at + size > keys.length) break;
		if (keys.toString('latin1', at + 8, at + size).includes('.location.')) located.add(index);
		at += size;
	}
	for (const item of boxes(children.find((box) => box.type === 'ilst')?.body ?? Buffer.alloc(0))) {
		if (!located.has(item.name.readUInt32BE(0))) continue;
		// data 상자의 앞 8바이트(값의 종류와 언어)는 두고 값만 비운다.
		for (const value of boxes(item.body)) if (value.type === 'data') value.body.fill(0, 8);
	}
	if (depth < 4) for (const box of children) if (box.type === 'udta') cleanBoxes(box.body, depth + 1);
}

/** TIFF 안의 GPS 항목과 그 값을 0으로 채운다. 모양이 어긋난 곳은 범위를 넘지 않게 건너뛴다. */
function clearGps(tiff: Buffer) {
	const order = tiff.toString('latin1', 0, 2);
	if (order !== 'II' && order !== 'MM') return;
	const little = order === 'II';
	const u16 = (at: number) => (at + 2 <= tiff.length ? (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at)) : 0);
	const u32 = (at: number) => (at + 4 <= tiff.length ? (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at)) : 0);
	/** 목록 하나의 항목 위치 */
	const entries = (ifd: number) => Array.from({ length: u16(ifd) }, (_, i) => ifd + 2 + i * 12).filter((at) => at + 12 <= tiff.length);

	// 첫 목록(IFD0)과 그다음 목록(IFD1)까지만 본다.
	for (let ifd = u32(4), seen = 0; ifd && seen < 2; ifd = u32(ifd + 2 + u16(ifd) * 12), seen++) {
		for (const entry of entries(ifd)) {
			if (u16(entry) !== GPS_POINTER) continue;
			const gps = u32(entry + 8);
			if (!gps || gps + 2 > tiff.length) continue;
			const found = entries(gps);
			for (const at of found) {
				const size = (SIZE[u16(at + 2)] ?? 1) * u32(at + 4);
				if (size > 4) tiff.fill(0, Math.min(u32(at + 8), tiff.length), Math.min(u32(at + 8) + size, tiff.length));
			}
			for (const at of found) tiff.fill(0, at, at + 12);
			tiff.fill(0, gps, gps + 2);
		}
	}
}
