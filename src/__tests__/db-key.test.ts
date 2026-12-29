import { toSqlCipherRawKey } from '@/db/key';

const LOWER = 'ab12'.repeat(16);
const UPPER = 'AB12CD34'.repeat(8);

describe('toSqlCipherRawKey', () => {
  it('wraps a 64-char lowercase hex key as x\'...\'', () => {
    expect(LOWER).toHaveLength(64);
    expect(toSqlCipherRawKey(LOWER)).toBe(`x'${LOWER}'`);
  });

  it('accepts uppercase hex', () => {
    expect(UPPER).toHaveLength(64);
    expect(toSqlCipherRawKey(UPPER)).toBe(`x'${UPPER}'`);
  });

  const invalid: [string, unknown][] = [
    ['empty string', ''],
    ['63 characters', 'a'.repeat(63)],
    ['65 characters', 'a'.repeat(65)],
    ['non-hex characters', 'g'.repeat(64)],
    ['already wrapped x\'..\'', `x'${LOWER}'`],
    ['trailing newline', `${LOWER}\n`],
    ['leading space', ` ${LOWER}`],
    ['undefined', undefined],
    ['null', null],
    ['a number', 12345],
    ['a Buffer-like array', [1, 2, 3]],
  ];

  it.each(invalid)('rejects %s', (_name, key) => {
    expect(() => toSqlCipherRawKey(key)).toThrow(/64 hexadecimal characters/);
  });

  it('never puts the rejected key in the error message', () => {
    for (const key of [`${LOWER}\n`, `x'${LOWER}'`, `${LOWER}0`, 'z'.repeat(64)]) {
      let message = '';
      try {
        toSqlCipherRawKey(key);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe('');
      expect(message).not.toContain(key.trim());
      expect(message).not.toContain(LOWER);
    }
  });
});
