/*
 * JPEG 사진의 촬영 위치를 지운다. 파일 길이와 다른 정보의 위치가 바뀌지 않게 같은 자리를 비우기만 한다.
 * 사진 안에 붙은 다른 그림(미리 보기, HDR)의 EXIF도 지우려고 파일 전체에서 찾는다.
 */

/** EXIF 값 종류별 한 개의 바이트 수 */
const SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };
const GPS_POINTER = 0x8825;

export const isJpeg = (data: Uint8Array) => data[0] === 0xff && data[1] === 0xd8;

/** data를 직접 고친다. */
export function removeLocation(data: Uint8Array) {
	const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
	// EXIF: APP1(FF E1), 길이 2바이트, "Exif\0\0", TIFF 순서다.
	for (let at = file.indexOf('Exif\0\0', 4, 'latin1'); at >= 0; at = file.indexOf('Exif\0\0', at + 6, 'latin1')) {
		if (file[at - 4] !== 0xff || file[at - 3] !== 0xe1) continue;
		clearGps(file.subarray(at + 6, at - 2 + file.readUInt16BE(at - 2)));
	}
	// XMP에도 위치를 적는 앱이 있다.
	const text = file.toString('latin1');
	for (const match of text.matchAll(/exif:GPS\w+="[^"]*"|<exif:GPS(\w+)[\s>][\s\S]{0,2000}?<\/exif:GPS\1>/g))
		file.fill(' ', match.index, match.index + match[0].length, 'latin1');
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
