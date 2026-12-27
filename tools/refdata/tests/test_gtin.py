import pytest
from gtin import check_digit_ok, is_weighed_code, normalise_gtin14


def with_check_digit(body: str) -> str:
    """Append the GS1 check digit to a code body (test helper)."""
    total = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(reversed(body)))
    return body + str((10 - total % 10) % 10)


@pytest.mark.parametrize(
    "code",
    [
        "4006381333931",  # EAN-13
        "96385074",  # EAN-8
        "036000291452",  # UPC-A
        "10614141000415",  # GTIN-14
    ],
)
def test_check_digit_ok_for_known_valid_codes(code):
    assert check_digit_ok(code)


def test_check_digit_rejects_wrong_digit():
    assert not check_digit_ok("4006381333932")


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("4006381333931", "04006381333931"),
        ("96385074", "00000096385074"),
        ("036000291452", "00036000291452"),
        ("10614141000415", "10614141000415"),
        ("  4006381333931\n", "04006381333931"),
    ],
)
def test_normalise_pads_valid_codes_to_gtin14(raw, expected):
    assert normalise_gtin14(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "12345",  # too short
        "123456789",  # 9 digits is no GTIN length
        "123456789012345",  # too long
        "400638133393X",  # not a digit
        "4006381333932",  # wrong check digit
        "٤٠٠٦٣٨١٣٣٣٩٣١",  # non-ASCII digits that str.isdigit() accepts
    ],
)
def test_normalise_rejects_invalid_input(raw):
    assert normalise_gtin14(raw) is None


@pytest.mark.parametrize("prefix", ["20", "25", "29"])
def test_weighed_codes_are_never_saved(prefix):
    code = with_check_digit(prefix + "1234567890")
    assert check_digit_ok(code)
    assert is_weighed_code(code.zfill(14))
    assert normalise_gtin14(code) is None


@pytest.mark.parametrize("prefix", ["19", "30"])
def test_neighbouring_prefixes_are_normal_products(prefix):
    code = with_check_digit(prefix + "1234567890")
    assert normalise_gtin14(code) == code.zfill(14)


def test_gtin14_with_indicator_digit_is_not_weighed():
    # Indicator digit 1 + "20..." is a case/pack GTIN-14, not an in-store weighed EAN-13.
    code = with_check_digit("1201234567890")
    assert normalise_gtin14(code) == code
