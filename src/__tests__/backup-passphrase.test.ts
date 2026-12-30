import {
  estimateBits,
  MAX_PASSPHRASE_LENGTH,
  MIN_PASSPHRASE_LENGTH,
  passphraseLength,
  passphraseProblem,
  passphraseStrength,
  strengthHint,
} from '@/backup/passphrase';

describe('backup passphrase rules', () => {
  it('needs at least 12 characters, counted as code points after NFC', () => {
    expect(MIN_PASSPHRASE_LENGTH).toBe(12);
    expect(passphraseProblem('a'.repeat(11), 'a'.repeat(11))).toMatch(/at least 12/);
    expect(passphraseProblem('abcdefghijkl', 'abcdefghijkl')).toBeNull();
    // 11 emoji are 22 UTF-16 units but 11 characters.
    expect(passphraseLength('😀'.repeat(11))).toBe(11);
    expect(passphraseProblem('😀'.repeat(11), '😀'.repeat(11))).toMatch(/at least 12/);
    // "e" + combining accent is one character after NFC.
    expect(passphraseLength('café')).toBe(4);
  });

  it('has an upper limit', () => {
    const long = 'a'.repeat(MAX_PASSPHRASE_LENGTH + 1);
    expect(passphraseProblem(long, long)).toMatch(/at most/);
  });

  it('needs both fields to match (after NFC)', () => {
    expect(passphraseProblem('correct horse battery', 'correct horse batter')).toMatch(/do not match/);
    expect(passphraseProblem('café au lait 12', 'café au lait 12')).toBeNull();
  });

  it.each([
    ['', 'too-short'],
    ['Tr0ub4dor&3', 'too-short'],
    ['aaaaaaaaaaaaaaaaaaaa', 'weak'],
    ['abcabcabcabcabcabc', 'weak'],
    ['Summer2024!!', 'fair'],
    ['correct horse battery staple', 'strong'],
    ['lamp-orbit-cello-brisk', 'strong'],
  ])('rates %p as %s', (passphrase, strength) => {
    expect(passphraseStrength(passphrase)).toBe(strength);
  });

  it('gives a hint for every rating', () => {
    expect(strengthHint('short')).toMatch(/Too short/);
    expect(strengthHint('aaaaaaaaaaaaaaaa')).toMatch(/Weak/);
    expect(strengthHint('correct horse battery staple')).toBe('Strong.');
  });

  it('counts few distinct characters as little entropy', () => {
    expect(estimateBits('ab'.repeat(30))).toBeLessThan(estimateBits('abcdefghij'));
    expect(estimateBits('')).toBe(0);
  });
});
