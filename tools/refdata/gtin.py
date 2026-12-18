"""Barcode helpers for the reference-data build (see docs/concept.md, "Food and exercise data").

Barcodes are stored as GTIN-14. Weighed-product codes (EAN-13 starting 20-29) carry a
price or weight, so they are never saved as a product barcode.
"""


def check_digit_ok(digits: str) -> bool:
    """Return True if the last digit is a valid GS1 check digit."""
    body, check = digits[:-1], int(digits[-1])
    total = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(body)))
    return (10 - total % 10) % 10 == check


def normalise_gtin14(raw: str) -> str | None:
    """Return the barcode as a 14-digit GTIN, or None if it is invalid or a weighed code."""
    digits = raw.strip()
    # isascii(): str.isdigit() also accepts e.g. Arabic-Indic digits.
    if not (digits.isascii() and digits.isdigit()) or len(digits) not in (8, 12, 13, 14):
        return None
    gtin = digits.zfill(14)
    if not check_digit_ok(gtin):
        return None
    if is_weighed_code(gtin):
        return None
    return gtin


def is_weighed_code(gtin14: str) -> bool:
    """EAN-13 codes with prefix 20-29 are in-store weighed/priced items."""
    return gtin14.startswith("0") and 20 <= int(gtin14[1:3]) <= 29


if __name__ == "__main__":
    # valid EAN-13, valid EAN-8, weighed code (rejected), too short (rejected)
    for code in ["8710400280781", "96385074", "2012345678903", "12345"]:
        print(code, "->", normalise_gtin14(code))
