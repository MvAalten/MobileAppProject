import copy
import json

import pytest
from build_seed import (
    RAW_DIR,
    SEED_PATH,
    ValidationError,
    build_seed_text,
    check_raw_files,
    validate_exercises,
)
from source import SOURCE_FILES

RAW_BYTES = (RAW_DIR / SOURCE_FILES[0][0]).read_bytes()


def exercise(**overrides) -> dict:
    base = {
        "id": "Test_Curl",
        "name": "Test Curl",
        "force": "pull",
        "level": "beginner",
        "mechanic": "isolation",
        "equipment": "dumbbell",
        "primaryMuscles": ["biceps"],
        "secondaryMuscles": ["forearms"],
        "instructions": ["Hold the dumbbell.", "", "Curl it up."],
        "category": "strength",
        "images": [],
    }
    base.update(overrides)
    return base


def test_valid_exercise_becomes_a_seed_row_with_blank_steps_dropped():
    [row] = validate_exercises([exercise(name="  Test Curl  ")])
    assert row == {
        "id": "Test_Curl",
        "name": "Test Curl",
        "category": "strength",
        "primaryMuscles": ["biceps"],
        "secondaryMuscles": ["forearms"],
        "equipment": "dumbbell",
        "instructions": "Hold the dumbbell.\nCurl it up.",
    }


def test_empty_secondary_muscles_and_instructions_are_allowed():
    [row] = validate_exercises([exercise(secondaryMuscles=[], instructions=[])])
    assert row["secondaryMuscles"] == []
    assert row["instructions"] == ""


@pytest.mark.parametrize(
    "field, value",
    [
        ("name", ""),
        ("name", "   "),
        ("name", None),
        ("category", ""),
        ("equipment", " "),
        ("primaryMuscles", []),
        ("primaryMuscles", [""]),
        ("primaryMuscles", "biceps"),
        ("secondaryMuscles", None),
        ("instructions", "one long string"),
        ("id", ""),
    ],
)
def test_bad_field_is_rejected(field, value):
    with pytest.raises(ValidationError):
        validate_exercises([exercise(**{field: value})])


def test_duplicate_id_is_rejected():
    with pytest.raises(ValidationError, match="duplicate id"):
        validate_exercises([exercise(), exercise(name="Other")])


def test_top_level_must_be_a_list_and_items_must_be_objects():
    with pytest.raises(ValidationError, match="JSON array"):
        validate_exercises({"exercises": []})
    with pytest.raises(ValidationError, match="not an object"):
        validate_exercises(["nope"])


def test_every_problem_is_reported_together():
    bad = [exercise(name=""), exercise(id="Test_Curl", equipment="")]
    with pytest.raises(ValidationError) as info:
        validate_exercises(bad)
    message = str(info.value)
    assert "missing or empty name" in message
    assert "missing or empty equipment" in message
    assert "duplicate id" in message


def test_build_is_deterministic_and_keeps_source_order():
    first = build_seed_text(RAW_BYTES)
    assert first == build_seed_text(RAW_BYTES)
    ids = [row["id"] for row in json.loads(first)["exercises"]]
    raw_ids = [row["id"] for row in json.loads(RAW_BYTES)]
    assert ids == raw_ids


def test_generated_seed_matches_the_committed_seed():
    assert SEED_PATH.read_text(encoding="utf-8") == build_seed_text(RAW_BYTES), (
        "src/exercises/exercise-seed.json is stale; run make refdata-exercises"
    )


def test_committed_raw_files_match_their_pinned_hashes():
    check_raw_files()


def test_a_changed_raw_file_is_refused(tmp_path):
    for name, _url_path, _sha in SOURCE_FILES:
        (tmp_path / name).write_bytes((RAW_DIR / name).read_bytes())
    check_raw_files(tmp_path)
    (tmp_path / SOURCE_FILES[0][0]).write_bytes(RAW_BYTES.replace(b"Curl", b"Kurl", 1))
    with pytest.raises(ValidationError, match="expected"):
        check_raw_files(tmp_path)


def test_seed_has_one_row_per_raw_exercise():
    raw = copy.deepcopy(json.loads(RAW_BYTES))
    seed = json.loads(build_seed_text(RAW_BYTES))
    assert len(seed["exercises"]) == len(raw)
