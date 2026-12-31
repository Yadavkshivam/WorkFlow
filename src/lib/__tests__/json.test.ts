import { parseJson, storable } from '@/lib/json';

it('leaves out what the database can’t store, and keeps everything else (BUG-9)', () => {
  expect(parseJson('{"a\\u0000":["x\\u0000y",{"b":"\\ud83d\\ude00"}],"c":1,"d":null}')).toEqual({ a: ['xy', { b: '😀' }], c: 1, d: null });
  expect(storable('😀'.slice(0, 1))).toBe('\ufffd');
  expect(storable(['😀'.slice(1), 'ok 😀'])).toEqual(['\ufffd', 'ok 😀']);
  const date = new Date();
  const fine = { a: [1, 'text\n\t', { b: true }], date };
  expect(storable(fine)).toBe(fine);
  expect(storable({ date, x: '\u0000' })).toEqual({ date, x: '' });
  for (const value of [null, undefined, 0, false]) expect(storable(value)).toBe(value);
  expect(() => parseJson('{')).toThrow();
});
