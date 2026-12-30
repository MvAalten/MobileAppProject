"""Barcode helpers for the reference-data build (see docs/concept.md, "Food and exercise data").

Barcodes are stored as GTIN-14. The app has a TypeScript port in src/barcode/gtin.ts; both run
the shared vectors in tools/refdata/tests/gtin_vectors.json, so change them together.

Rules (GS1 General Specifications):
- Accepted lengths: 8 (EAN-8), 12 (UPC-A), 13 (EAN-13) and 14 (GTIN-14) ASCII digits, left-padded
  with zeros to 14. Only ASCII whitespace around the code is stripped.
- The last digit is the GS1 mod-10 check digit. All-zero codes are rejected.
- Restricted circulation numbers (in-store, weighed or priced items) are not product ids:
  GTIN-12/13 with GS1 prefix 02, 04 or 20-29 (so UPC-A starting 2 or 4), and GTIN-8 starting
  0 or 2. They are classified "restricted" and never saved as a product barcode.
- UPC-E (8 digits, number system 0 or 1) is only accepted when the caller says the code is UPC-E,
  because 8 digits alone cannot tell UPC-E from EAN-8. It is expanded to UPC-A first.
"""

from typing import Literal

Kind = Literal["product", "restricted", "invalid"]

_ASCII_WHITESPACE = " \t\n\r\x0b\x0c"
_GTIN_LENGTHS = (8, 12, 13, 14)
_BODY_LENGTHS = tuple(n - 1 for n in _GTIN_LENGTHS)


def _is_ascii_digits(s: str) -> bool:
    # isascii(): str.isdigit() also accepts e.g. Arabic-Indic digits.
    return s.isascii() and s.isdigit()


def compute_check_digit(body: str) -> str:
    """Return the GS1 mod-10 check digit for a code body (all digits except the check digit).

    Raises ValueError unless body is 7, 11, 12 or 13 ASCII digits.
    """
    if len(body) not in _BODY_LENGTHS or not _is_ascii_digits(body):
        raise ValueError("check digit body must be 7, 11, 12 or 13 ASCII digits")
    total = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(body)))
    return str((10 - total % 10) % 10)


def check_digit_ok(digits: str) -> bool:
    """Return True if the last digit is a valid GS1 check digit (False if it is not a GTIN)."""
    if len(digits) not in _GTIN_LENGTHS or not _is_ascii_digits(digits):
        return False
    return compute_check_digit(digits[:-1]) == digits[-1]


def expand_upce(raw: str) -> str | None:
    """Expand an 8-digit UPC-E code to its 12-digit UPC-A, or None if it is not valid UPC-E."""
    code = raw.strip(_ASCII_WHITESPACE)
    if len(code) != 8 or not _is_ascii_digits(code) or code[0] not in "01":
        return None
    # Non-canonical UPC-E (a UPC-A that GS1 would compress another way) is accepted on purpose:
    # it still expands to a valid UPC-A.
    ns, d, check = code[0], code[1:7], code[7]
    last = d[5]
    if last in "012":
        body = d[0:2] + last + "0000" + d[2:5]
    elif last == "3":
        body = d[0:3] + "00000" + d[3:5]
    elif last == "4":
        body = d[0:4] + "00000" + d[4]
    else:
        body = d[0:5] + "0000" + last
    upca = ns + body + check
    return upca if check_digit_ok(upca) else None


def is_restricted_code(gtin14: str, digits: int = 14) -> bool:
    """True for restricted circulation numbers: in-store, weighed or priced items, not products.

    `digits` is the length of the code as scanned (8, 12, 13 or 14): RCN-8 is a GTIN-8 rule, so a
    12-digit UPC-A with leading zeros is never read as one.
    Raises ValueError unless gtin14 is exactly 14 ASCII digits.
    """
    if len(gtin14) != 14 or not _is_ascii_digits(gtin14):
        raise ValueError("gtin14 must be exactly 14 ASCII digits")
    if gtin14[0] != "0":
        return False  # GTIN-14 with an indicator digit: a trade-item group, never an RCN
    if digits == 8 and gtin14.startswith("000000"):
        return gtin14[6] in "02"  # GTIN-8: RCN-8 prefixes 0 and 2
    prefix = gtin14[1:3]  # GS1 prefix of the GTIN-13 (a GTIN-12 reads as "0" + UPC-A)
    return prefix in ("02", "04") or "20" <= prefix <= "29"


def classify_barcode(raw: str, *, upc_e: bool = False) -> tuple[Kind, str | None]:
    """Return (kind, gtin14). gtin14 is set for "product" and "restricted", None for "invalid"."""
    if upc_e:
        upca = expand_upce(raw)
        if upca is None:
            return "invalid", None
        digits = upca
    else:
        digits = raw.strip(_ASCII_WHITESPACE)
    if len(digits) not in _GTIN_LENGTHS or not _is_ascii_digits(digits):
        return "invalid", None
    gtin = digits.zfill(14)
    if gtin == "0" * 14 or not check_digit_ok(gtin):
        return "invalid", None
    if is_restricted_code(gtin, len(digits)):
        return "restricted", gtin
    return "product", gtin


def normalise_gtin14(raw: str, *, upc_e: bool = False) -> str | None:
    """Return the barcode as a 14-digit GTIN, or None if it is invalid or a restricted code."""
    kind, gtin = classify_barcode(raw, upc_e=upc_e)
    return gtin if kind == "product" else None


if __name__ == "__main__":
    # valid EAN-13, valid EAN-8, weighed code (rejected), too short (rejected)
    for code in ["8710400280781", "96385074", "2012345678903", "12345"]:
        print(code, "->", normalise_gtin14(code))
