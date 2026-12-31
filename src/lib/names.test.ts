import { describe, expect, test } from 'bun:test';
import { BUCKET_NAME, NAME, nameError, RESERVED_NAMES } from './names.ts';

describe('nameError', () => {
	test('reports wrong characters while typing', () => {
		expect(nameError('database', 'Blog', false)).toContain('대문자');
		expect(nameError('database', 'my blog', false)).toContain('공백');
		expect(nameError('database', 'my.blog', false)).toContain('하이픈');
		expect(nameError('bucket', 'my.blog', false)).toBe('');
		expect(nameError('account', '-a', false)).toContain('시작');
	});

	test('waits for the end of input for problems more typing can fix', () => {
		for (const [kind, name] of [['database', 'my-'], ['bucket', 'ab'], ['account', 'api']] as const) {
			expect(nameError(kind, name, false)).toBe('');
			expect(nameError(kind, name, true)).not.toBe('');
		}
	});

	test('agrees with the server rules on finished names', () => {
		const names = ['', 'a', 'ab', '1', '2026-survey', 'a-', '-a', 'a.b', 'A', '가', 'settings', 'a'.repeat(39), 'a'.repeat(40), 'a'.repeat(63), 'a'.repeat(64)];
		for (const name of names.filter(Boolean)) {
			expect(nameError('database', name, true) === '').toBe(NAME.test(name) && !RESERVED_NAMES.has(name));
			expect(nameError('bucket', name, true) === '').toBe(BUCKET_NAME.test(name));
		}
	});
});
