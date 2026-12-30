import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  type BarcodeKind,
  checkDigitOk,
  classifyBarcode,
  computeCheckDigit,
  expandUpcE,
  isRestrictedCode,
  normaliseGtin14,
} from '@/barcode/gtin';

// Shared with pytest (tools/refdata/tests/test_gtin.py), so the app and the build can't drift.
interface NormaliseVector {
  note: string;
  input: string;
  upcE?: boolean;
  kind: BarcodeKind;
  gtin14: string | null;
}
interface UpcEVector {
  note: string;
  input: string;
  upcA: string | null;
}
interface CheckDigitVector {
  digits: string;
  valid: boolean;
}
interface ComputeCheckDigitVector {
  note: string;
  body: string;
  check?: string;
  error?: boolean;
}
interface IsRestrictedVector {
  note: string;
  gtin14: string;
  restricted?: boolean;
  error?: boolean;
  /** Digits of the scanned code (RCN-8 needs 8); defaults to 14. */
  digits?: number;
}
interface Vectors {
  normalise: NormaliseVector[];
  upcE: UpcEVector[];
  checkDigit: CheckDigitVector[];
  computeCheckDigit: ComputeCheckDigitVector[];
  isRestricted: IsRestrictedVector[];
}

const vectors: Vectors = JSON.parse(
  readFileSync(join(__dirname, '../../tools/refdata/tests/gtin_vectors.json'), 'utf8'),
);

describe('shared GTIN vectors', () => {
  it('loads a non-trivial set', () => {
    expect(vectors.normalise.length).toBeGreaterThan(50);
    expect(new Set(vectors.normalise.map((v) => v.kind))).toEqual(
      new Set(['product', 'restricted', 'invalid']),
    );
  });

  it.each(vectors.normalise.map((v) => [v.note, v] as const))('classify: %s', (_note, v) => {
    expect(classifyBarcode(v.input, { upcE: v.upcE ?? false })).toEqual({
      kind: v.kind,
      gtin14: v.gtin14,
    });
  });

  it.each(vectors.normalise.map((v) => [v.note, v] as const))('normalise: %s', (_note, v) => {
    const expected = v.kind === 'product' ? v.gtin14 : null;
    expect(normaliseGtin14(v.input, { upcE: v.upcE ?? false })).toBe(expected);
  });

  it.each(vectors.upcE.map((v) => [v.note, v] as const))('expandUpcE: %s', (_note, v) => {
    expect(expandUpcE(v.input)).toBe(v.upcA);
  });

  it.each(vectors.checkDigit.map((v) => [JSON.stringify(v.digits), v] as const))(
    'checkDigitOk(%s)',
    (_label, v) => {
      expect(checkDigitOk(v.digits)).toBe(v.valid);
    },
  );

  it.each(vectors.computeCheckDigit.map((v) => [v.note, v] as const))(
    'computeCheckDigit: %s',
    (_note, v) => {
      if (v.error) {
        expect(() => computeCheckDigit(v.body)).toThrow(Error);
      } else {
        expect(computeCheckDigit(v.body)).toBe(v.check);
      }
    },
  );

  it.each(vectors.isRestricted.map((v) => [v.note, v] as const))('isRestrictedCode: %s', (_note, v) => {
    if (v.error) {
      expect(() => isRestrictedCode(v.gtin14)).toThrow(Error);
    } else {
      expect(isRestrictedCode(v.gtin14, v.digits ?? 14)).toBe(v.restricted);
    }
  });
});

describe('TypeScript-only checks', () => {
  it('computes known check digits', () => {
    expect(computeCheckDigit('400638133393')).toBe('1');
    expect(computeCheckDigit('03600029145')).toBe('2');
  });

  it('defaults to no UPC-E expansion', () => {
    expect(normaliseGtin14('04252614')).toBeNull();
    expect(normaliseGtin14('04252614', { upcE: true })).toBe('00042100005264');
  });

  it.each('0123456789'.split(''))(
    'UPC-A number system %s classifies like its EAN-13 form',
    (digit) => {
      const body = `${digit}1234567890`;
      const upcA = body + computeCheckDigit(body);
      expect(classifyBarcode(upcA)).toEqual(classifyBarcode(`0${upcA}`));
      expect(classifyBarcode(upcA).kind).toBe(digit === '2' || digit === '4' ? 'restricted' : 'product');
    },
  );
});
