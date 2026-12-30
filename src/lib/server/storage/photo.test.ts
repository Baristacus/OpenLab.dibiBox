import { expect, test } from 'bun:test';
import { mediaType, removeLocation } from './photo.ts';

const latin = (text: string) => Buffer.from(text, 'latin1');
const u32 = (value: number) => {
	const bytes = Buffer.alloc(4);
	bytes.writeUInt32BE(value);
	return bytes;
};
const box = (type: string, ...body: Buffer[]) => {
	const content = Buffer.concat(body);
	return Buffer.concat([u32(content.length + 8), latin(type), content]);
};
const chunk = (type: string, body: Buffer) => {
	const named = Buffer.concat([latin(type), body]);
	return Buffer.concat([u32(body.length), named, u32(Bun.hash.crc32(named))]);
};

/** GPS 목록에 위도 하나가 있는 가장 작은 TIFF */
function tiff() {
	const data = Buffer.alloc(80);
	data.write('MM\0*', 0, 'latin1');
	data.writeUInt32BE(8, 4);
	data.writeUInt16BE(1, 8);
	data.writeUInt16BE(0x8825, 10);
	data.writeUInt16BE(4, 12);
	data.writeUInt32BE(1, 14);
	data.writeUInt32BE(26, 18);
	data.writeUInt16BE(1, 26);
	data.writeUInt16BE(2, 28);
	data.writeUInt16BE(5, 30);
	data.writeUInt32BE(3, 32);
	data.writeUInt32BE(50, 36);
	data.fill(7, 50, 74);
	return data;
}

const cleaned = (data: Buffer) => {
	const copy = Buffer.from(data);
	removeLocation(copy);
	expect(copy.length).toBe(data.length);
	return copy;
};

test('PNG: EXIF and XMP chunks lose the location and keep valid checksums', () => {
	const xmp = (compressed: number) =>
		Buffer.concat([latin(`XML:com.adobe.xmp\0${String.fromCharCode(compressed)}\0\0\0`), latin('<a exif:GPSLatitude="37,30N"/>')]);
	const png = Buffer.concat([latin('\x89PNG\r\n\x1a\n'), chunk('eXIf', tiff()), chunk('iTXt', xmp(0)), chunk('iTXt', xmp(1)), chunk('IEND', Buffer.alloc(0))]);
	expect(mediaType(png)).toBe('png');
	const clean = cleaned(png);
	expect(clean.toString('latin1')).not.toContain('37,30N');
	const types: string[] = [];
	for (let at = 8; at < clean.length; ) {
		const end = at + 8 + clean.readUInt32BE(at);
		expect(clean.readUInt32BE(end)).toBe(Bun.hash.crc32(clean.subarray(at + 4, end)));
		types.push(clean.toString('latin1', at + 4, at + 8));
		at = end + 4;
	}
	// 압축한 XMP는 고칠 수 없어 뜻 없는 덩어리가 된다.
	expect(types).toEqual(['eXIf', 'iTXt', 'dbBx', 'IEND']);
});

test('HEIC: the GPS list is cleared wherever the EXIF block sits', () => {
	const heic = box('ftyp', latin('heic\0\0\0\0mif1'));
	const file = Buffer.concat([heic, box('mdat', latin('....'), u32(6), latin('Exif\0\0'), tiff())]);
	expect(mediaType(file)).toBe('heif');
	expect(cleaned(file).includes(Buffer.alloc(24, 7))).toBe(false);
});

test('video: location atoms and Apple metadata are cleared, everything else stays', () => {
	const key = (name: string) => box('mdta', latin(name));
	const value = (index: number, text: string) => box(String.fromCharCode(0, 0, 0, index), box('data', u32(1), u32(0), latin(text)));
	const meta = box(
		'meta',
		box('hdlr', Buffer.alloc(24)),
		box('keys', u32(0), u32(2), key('com.apple.quicktime.location.ISO6709'), key('com.apple.quicktime.model')),
		box('ilst', value(1, '+37.5665+126.9780/'), value(2, 'TestCam'))
	);
	const user = box('udta', box('\xa9xyz', latin('+37.5665+126.9780/')), box('loci', latin('+37.5665')), box('\xa9nam', latin('title')));
	const file = Buffer.concat([box('ftyp', latin('qt  \0\0\0\0')), box('mdat', Buffer.alloc(32, 9)), box('moov', meta, box('trak', user))]);
	expect(mediaType(file)).toBe('video');
	const clean = cleaned(file).toString('latin1');
	expect(clean).not.toContain('37.5665');
	for (const kept of ['TestCam', 'title', '\t'.repeat(32)]) expect(clean).toContain(kept);
});

test('broken or unknown files pass through without errors', () => {
	const broken = [
		Buffer.concat([latin('\x89PNG\r\n\x1a\n'), u32(0xffffffff), latin('eXIf')]),
		Buffer.concat([box('ftyp', latin('isom')), u32(2), latin('moov')]),
		Buffer.concat([box('ftyp', latin('heic')), latin('MM\0*'), u32(0xffffffff)]),
		Buffer.concat([u32(1), latin('moov'), Buffer.alloc(8, 0xff)])
	];
	for (const file of broken) expect(cleaned(file).equals(file)).toBe(true);
	expect(mediaType(latin('GIF89a......'))).toBeNull();
});
