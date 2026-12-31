import { inputsForHistory } from '@/modules/apps/fields';
import { parseJson, storable } from '@/lib/json';
import { cut } from '@/lib/text';

it('leaves out what the database can’t store, and keeps everything else (BUG-9)', () => {
  expect(parseJson('{"a\\u0000":["x\\u0000y",{"b":"\\ud83d\\ude00"}],"c":1,"d":null}')).toEqual({ a: ['xy', { b: '😀' }], c: 1, d: null });
  expect(storable(`a${'😀'.slice(0, 1)}`)).toBe('a');
  expect(storable(['😀'.slice(1), 'ok 😀'])).toEqual(['', 'ok 😀']);
  const date = new Date();
  const fine = { a: [1, 'text\n\t', { b: true }], date };
  expect(storable(fine)).toBe(fine);
  expect(storable({ date, x: '\u0000' })).toEqual({ date, x: '' });
  for (const value of [null, undefined, 0, false]) expect(storable(value)).toBe(value);
  expect(() => parseJson('{')).toThrow();
});

it('cuts a text before an emoji, not through it (BUG-23)', () => {
  expect([cut('ab😀', 2), cut('ab😀', 3), cut('ab😀', 4), cut('ab😀c', 4)]).toEqual(['ab', 'ab', 'ab😀', 'ab😀']);
  const field = { id: 'f', name: 'f', label: 'F', type: 'file' as const, required: false };
  expect(inputsForHistory([field], { f: `${'a'.repeat(1999)}😀 rest` })).toEqual({ f: `${'a'.repeat(1999)}…` });
});
