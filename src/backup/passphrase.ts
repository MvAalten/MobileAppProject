/**
 * Rules and a strength hint for the backup passphrase. The backup can be copied anywhere
 * (cloud drive, chat) and then attacked offline, so Argon2id only slows guessing down; the
 * passphrase has to be long. The hint is a rough estimate, not a guarantee.
 */

/** Characters (Unicode code points, after NFC). */
export const MIN_PASSPHRASE_LENGTH = 12;
export const MAX_PASSPHRASE_LENGTH = 1024;

export type PassphraseStrength = 'too-short' | 'weak' | 'fair' | 'strong';

export function passphraseLength(passphrase: string): number {
  return [...passphrase.normalize('NFC')].length;
}

/**
 * Rough entropy: length × log2(size of the character classes used), capped when few distinct
 * characters are used ("aaaaaaaaaaaa", "abcabcabcabc"). Words from a dictionary are counted as
 * if they were random letters, which overestimates them; that is why "strong" needs 80 bits.
 */
export function estimateBits(passphrase: string): number {
  const chars = [...passphrase.normalize('NFC')];
  if (chars.length === 0) return 0;
  let pool = 0;
  if (chars.some((c) => /[a-z]/.test(c))) pool += 26;
  if (chars.some((c) => /[A-Z]/.test(c))) pool += 26;
  if (chars.some((c) => /[0-9]/.test(c))) pool += 10;
  if (chars.some((c) => c === ' ')) pool += 1;
  if (chars.some((c) => /[!-/:-@[-`{-~]/.test(c))) pool += 32;
  if (chars.some((c) => c.codePointAt(0)! > 0x7e)) pool += 100;
  const distinct = new Set(chars).size;
  const perChar = Math.log2(Math.max(pool, 2));
  return Math.min(chars.length, distinct * 3) * perChar;
}

export function passphraseStrength(passphrase: string): PassphraseStrength {
  if (passphraseLength(passphrase) < MIN_PASSPHRASE_LENGTH) return 'too-short';
  const bits = estimateBits(passphrase);
  if (bits >= 80) return 'strong';
  if (bits >= 60) return 'fair';
  return 'weak';
}

const HINTS: Record<PassphraseStrength, string> = {
  'too-short': `Too short: use at least ${MIN_PASSPHRASE_LENGTH} characters.`,
  weak: 'Weak: add more words or characters.',
  fair: 'Fair: one or two more words would make it strong.',
  strong: 'Strong.',
};

export function strengthHint(passphrase: string): string {
  return HINTS[passphraseStrength(passphrase)];
}

/**
 * Why `passphrase` and `confirmation` cannot be used, or null if they can. Weak passphrases
 * that are long enough are allowed: the hint warns, the user decides.
 */
export function passphraseProblem(passphrase: string, confirmation: string): string | null {
  const length = passphraseLength(passphrase);
  if (length < MIN_PASSPHRASE_LENGTH) {
    return `The passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`;
  }
  if (length > MAX_PASSPHRASE_LENGTH) {
    return `The passphrase must be at most ${MAX_PASSPHRASE_LENGTH} characters.`;
  }
  if (passphrase.normalize('NFC') !== confirmation.normalize('NFC')) {
    return 'The two passphrases do not match.';
  }
  return null;
}
