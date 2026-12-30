import json
from pathlib import Path

import pytest
from gtin import (
    check_digit_ok,
    classify_barcode,
    compute_check_digit,
    expand_upce,
    is_restricted_code,
    normalise_gtin14,
)

# Shared with the app's Jest suite (src/__tests__/barcode-gtin.test.ts), so the two can't drift.
VECTORS = json.loads((Path(__file__).parent / "gtin_vectors.json").read_text(encoding="utf-8"))


def vector_id(v: dict) -> str:
    return v["note"]


def with_check_digit(body: str) -> str:
    """Append the GS1 check digit to a code body (test helper)."""
    return body + compute_check_digit(body)


# ---- shared vectors ---------------------------------------------------------------------------


@pytest.mark.parametrize("v", VECTORS["normalise"], ids=vector_id)
def test_shared_classify_vectors(v):
    assert classify_barcode(v["input"], upc_e=v.get("upcE", False)) == (v["kind"], v["gtin14"])


@pytest.mark.parametrize("v", VECTORS["normalise"], ids=vector_id)
def test_shared_normalise_vectors(v):
    expected = v["gtin14"] if v["kind"] == "product" else None
    assert normalise_gtin14(v["input"], upc_e=v.get("upcE", False)) == expected


@pytest.mark.parametrize("v", VECTORS["upcE"], ids=vector_id)
def test_shared_upce_vectors(v):
    assert expand_upce(v["input"]) == v["upcA"]


@pytest.mark.parametrize("v", VECTORS["checkDigit"], ids=lambda v: repr(v["digits"]))
def test_shared_check_digit_vectors(v):
    assert check_digit_ok(v["digits"]) is v["valid"]


@pytest.mark.parametrize("v", VECTORS["computeCheckDigit"], ids=vector_id)
def test_shared_compute_check_digit_vectors(v):
    if v.get("error"):
        with pytest.raises(ValueError):
            compute_check_digit(v["body"])
    else:
        assert compute_check_digit(v["body"]) == v["check"]


@pytest.mark.parametrize("v", VECTORS["isRestricted"], ids=vector_id)
def test_shared_is_restricted_vectors(v):
    if v.get("error"):
        with pytest.raises(ValueError):
            is_restricted_code(v["gtin14"])
    else:
        assert is_restricted_code(v["gtin14"], v.get("digits", 14)) is v["restricted"]


def test_vectors_cover_every_kind_and_length():
    kinds = {v["kind"] for v in VECTORS["normalise"]}
    assert kinds == {"product", "restricted", "invalid"}
    product_lengths = {
        len(v["input"].strip())
        for v in VECTORS["normalise"]
        if v["kind"] == "product" and not v.get("upcE")
    }
    assert product_lengths == {8, 12, 13, 14}
    assert any(v.get("upcE") for v in VECTORS["normalise"])


# ---- Python-only checks -----------------------------------------------------------------------


def test_check_digit_rejects_wrong_digit():
    assert not check_digit_ok("4006381333932")


@pytest.mark.parametrize("digit", "0123456789")
def test_every_upc_a_number_system_matches_its_ean13_form(digit):
    # A UPC-A and the EAN-13 "0" + UPC-A are the same GTIN, so they must classify the same.
    upca = with_check_digit(digit + "1234567890")
    assert classify_barcode(upca) == classify_barcode("0" + upca)
    assert classify_barcode(upca)[0] == ("restricted" if digit in "24" else "product")


def test_upce_expansion_keeps_the_check_digit():
    upca = expand_upce("04252614")
    assert upca == "042100005264"
    assert check_digit_ok(upca)
