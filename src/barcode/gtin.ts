/**
 * Barcode normalisation to GTIN-14, the form barcodes are stored and looked up in.
 *
 * Port of tools/refdata/gtin.py (the reference-data build). Both run the shared vectors in
 * tools/refdata/tests/gtin_vectors.json, so a scanned code matches the database: change them
 * together. Rules (GS1 General Specifications):
 * - Accepted lengths: 8 (EAN-8), 12 (UPC-A), 13 (EAN-13) and 14 (GTIN-14) ASCII digits,
 *   left-padded with zeros to 14. Only ASCII whitespace around the code is stripped.
 * - The last digit is the GS1 mod-10 check digit. All-zero codes are rejected.
 * - Restricted circulation numbers (in-store, weighed or priced items) are not product ids:
 *   GTIN-12/13 with GS1 prefix 02, 04 or 20-29 (so UPC-A starting 2 or 4), and GTIN-8 starting
 *   0 or 2. They are classified "restricted" and never saved as a product barcode.
 * - UPC-E (8 digits, number system 0 or 1) is only accepted when the scanner reports UPC-E,
 *   because 8 digits alone cannot tell UPC-E from EAN-8. It is expanded to UPC-A first.
 */

export type BarcodeKind = 'product' | 'restricted' | 'invalid';

export type BarcodeClassification = {
  [K in BarcodeKind]: { kind: K; gtin14: K extends 'invalid' ? null : string };
}[BarcodeKind];

export interface NormaliseOptions {
  /** The scanner reported the symbology as UPC-E. */
  upcE?: boolean;
}

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);
const BODY_LENGTHS = new Set([7, 11, 12, 13]);
const ASCII_DIGITS = /^[0-9]+$/;
// Same set as Python's strip(" \t\n\r\x0b\x0c"); String.prototype.trim() strips more (NBSP, BOM).
const ASCII_WHITESPACE_EDGES = /^[ \t\n\r\v\f]+|[ \t\n\r\v\f]+$/g;

function stripAsciiWhitespace(raw: string): string {
  return raw.replace(ASCII_WHITESPACE_EDGES, '');
}

function isAsciiDigits(s: string): boolean {
  return ASCII_DIGITS.test(s);
}

/**
 * GS1 mod-10 check digit for a code body (all digits except the check digit).
 * Throws unless body is 7, 11, 12 or 13 ASCII digits.
 */
export function computeCheckDigit(body: string): string {
  if (!BODY_LENGTHS.has(body.length) || !isAsciiDigits(body)) {
    throw new Error('check digit body must be 7, 11, 12 or 13 ASCII digits');
  }
  let total = 0;
  for (let i = 0; i < body.length; i++) {
    const digit = body.charCodeAt(body.length - 1 - i) - 48;
    total += digit * (i % 2 === 0 ? 3 : 1);
  }
  return String((10 - (total % 10)) % 10);
}

/** True if the last digit is a valid GS1 check digit (false for anything that is not a GTIN). */
export function checkDigitOk(digits: string): boolean {
  if (!GTIN_LENGTHS.has(digits.length) || !isAsciiDigits(digits)) return false;
  return computeCheckDigit(digits.slice(0, -1)) === digits.slice(-1);
}

/** Expand an 8-digit UPC-E code to its 12-digit UPC-A, or null if it is not valid UPC-E. */
export function expandUpcE(raw: string): string | null {
  const code = stripAsciiWhitespace(raw);
  if (code.length !== 8 || !isAsciiDigits(code) || (code[0] !== '0' && code[0] !== '1')) {
    return null;
  }
  // Non-canonical UPC-E (a UPC-A that GS1 would compress another way) is accepted on purpose:
  // it still expands to a valid UPC-A.
  const ns = code[0];
  const d = code.slice(1, 7);
  const check = code[7];
  const last = d[5];
  let body: string;
  if (last === '0' || last === '1' || last === '2') {
    body = d.slice(0, 2) + last + '0000' + d.slice(2, 5);
  } else if (last === '3') {
    body = d.slice(0, 3) + '00000' + d.slice(3, 5);
  } else if (last === '4') {
    body = d.slice(0, 4) + '00000' + d[4];
  } else {
    body = d.slice(0, 5) + '0000' + last;
  }
  const upcA = ns + body + check;
  return checkDigitOk(upcA) ? upcA : null;
}

/**
 * True for restricted circulation numbers: in-store, weighed or priced items, not products.
 * `digits` is the length of the code as scanned (8, 12, 13 or 14): RCN-8 is a GTIN-8 rule, so a
 * 12-digit UPC-A with leading zeros is never read as one. Throws unless gtin14 is exactly
 * 14 ASCII digits.
 */
export function isRestrictedCode(gtin14: string, digits: number = 14): boolean {
  if (gtin14.length !== 14 || !isAsciiDigits(gtin14)) {
    throw new Error('gtin14 must be exactly 14 ASCII digits');
  }
  if (gtin14[0] !== '0') return false; // indicator digit: a trade-item group, never an RCN
  if (digits === 8 && gtin14.startsWith('000000')) return gtin14[6] === '0' || gtin14[6] === '2'; // RCN-8
  const prefix = gtin14.slice(1, 3); // GS1 prefix of the GTIN-13 (a GTIN-12 reads as "0" + UPC-A)
  return prefix === '02' || prefix === '04' || (prefix >= '20' && prefix <= '29');
}

/** Classify a scanned or imported barcode. gtin14 is set for "product" and "restricted". */
export function classifyBarcode(raw: string, options: NormaliseOptions = {}): BarcodeClassification {
  const invalid = { kind: 'invalid', gtin14: null } as const;
  let digits: string;
  if (options.upcE) {
    const upcA = expandUpcE(raw);
    if (upcA === null) return invalid;
    digits = upcA;
  } else {
    digits = stripAsciiWhitespace(raw);
  }
  if (!GTIN_LENGTHS.has(digits.length) || !isAsciiDigits(digits)) return invalid;
  const gtin14 = digits.padStart(14, '0');
  if (gtin14 === '00000000000000' || !checkDigitOk(gtin14)) return invalid;
  return { kind: isRestrictedCode(gtin14, digits.length) ? 'restricted' : 'product', gtin14 };
}

/** The barcode as a 14-digit GTIN, or null if it is invalid or a restricted code. */
export function normaliseGtin14(raw: string, options: NormaliseOptions = {}): string | null {
  const result = classifyBarcode(raw, options);
  return result.kind === 'product' ? result.gtin14 : null;
}
