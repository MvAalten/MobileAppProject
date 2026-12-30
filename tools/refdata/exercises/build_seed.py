"""Build the app's exercise seed from the committed raw files (offline, deterministic).

    make refdata-exercises          # writes src/exercises/exercise-seed.json
    python tools/refdata/exercises/build_seed.py --check   # exit 1 if the committed seed is stale

Validates every exercise (see `validate_exercises`) and fails without writing anything if one is
wrong. The seed keeps the source order. `tools/refdata/tests/test_exercises.py` runs the same
build and fails if the committed seed differs from it.
"""

import hashlib
import json
import sys
from pathlib import Path

from source import SOURCE_COMMIT, SOURCE_FILES, SOURCE_LICENSE, SOURCE_NAME

REPO_ROOT = Path(__file__).resolve().parents[3]
RAW_DIR = Path(__file__).resolve().parent / "raw"
SEED_PATH = REPO_ROOT / "src" / "exercises" / "exercise-seed.json"


class ValidationError(Exception):
    """Raised with every problem found, one per line."""


def _non_empty_text(value: object) -> bool:
    return isinstance(value, str) and value.strip() != ""


def _text_list(value: object, *, allow_empty: bool) -> bool:
    if not isinstance(value, list):
        return False
    if not allow_empty and not value:
        return False
    return all(_non_empty_text(item) for item in value)


def validate_exercises(raw: object) -> list[dict]:
    """Return the exercises as seed rows, or raise ValidationError listing every problem.

    Required: a unique non-empty `id`; non-empty `name`, `category` and `equipment`; at least one
    `primaryMuscles` name. `secondaryMuscles` may be empty. `instructions` must be a list of
    strings; blank steps are dropped and the rest are joined with newlines (the source has a few
    blank steps and two exercises with no instructions at all).
    """
    if not isinstance(raw, list):
        raise ValidationError("the top level must be a JSON array of exercises")

    problems: list[str] = []
    seen_ids: set[str] = set()
    rows: list[dict] = []
    for index, item in enumerate(raw):
        if not isinstance(item, dict) or not _non_empty_text(item.get("id")):
            problems.append(f"exercise {index}: not an object with a non-empty id")
            continue
        exercise_id = item["id"]
        where = f"exercise {index} ({exercise_id})"
        item_problems: list[str] = []
        if exercise_id in seen_ids:
            item_problems.append(f"{where}: duplicate id")
        seen_ids.add(exercise_id)

        for field in ("name", "category", "equipment"):
            if not _non_empty_text(item.get(field)):
                item_problems.append(f"{where}: missing or empty {field}")
        if not _text_list(item.get("primaryMuscles"), allow_empty=False):
            item_problems.append(f"{where}: primaryMuscles must be a non-empty list of names")
        if not _text_list(item.get("secondaryMuscles"), allow_empty=True):
            item_problems.append(f"{where}: secondaryMuscles must be a list of names")
        steps = item.get("instructions")
        if not isinstance(steps, list) or not all(isinstance(step, str) for step in steps):
            item_problems.append(f"{where}: instructions must be a list of strings")

        if item_problems:
            problems.extend(item_problems)
            continue
        rows.append(
            {
                "id": exercise_id,
                "name": item["name"].strip(),
                "category": item["category"].strip(),
                "primaryMuscles": [m.strip() for m in item["primaryMuscles"]],
                "secondaryMuscles": [m.strip() for m in item["secondaryMuscles"]],
                "equipment": item["equipment"].strip(),
                "instructions": "\n".join(s for s in (step.strip() for step in steps) if s),
            }
        )

    if problems:
        raise ValidationError("\n".join(problems))
    return rows


def check_raw_files(raw_dir: Path = RAW_DIR) -> None:
    """Raise ValidationError unless each committed raw file matches its pinned SHA-256."""
    for name, _url_path, expected in SOURCE_FILES:
        path = raw_dir / name
        if not path.is_file():
            raise ValidationError(f"missing raw file {path}; run make refdata-exercises-download")
        actual = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual != expected:
            raise ValidationError(f"{path} has SHA-256 {actual}, expected {expected}")


def build_seed_text(raw_bytes: bytes) -> str:
    """The seed file contents for the given raw exercises.json bytes. Deterministic."""
    exercises = validate_exercises(json.loads(raw_bytes.decode("utf-8")))
    document = {
        "source": SOURCE_NAME,
        "license": SOURCE_LICENSE,
        "sourceCommit": SOURCE_COMMIT,
        "exercises": exercises,
    }
    return json.dumps(document, indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str]) -> int:
    check_only = "--check" in argv
    try:
        check_raw_files()
        raw_bytes = (RAW_DIR / SOURCE_FILES[0][0]).read_bytes()
        text = build_seed_text(raw_bytes)
    except (ValidationError, json.JSONDecodeError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    if check_only:
        current = SEED_PATH.read_text(encoding="utf-8") if SEED_PATH.exists() else ""
        if current != text:
            print(f"error: {SEED_PATH} is stale; run make refdata-exercises", file=sys.stderr)
            return 1
        print(f"ok: {SEED_PATH} matches the raw files")
        return 0

    SEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    SEED_PATH.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {SEED_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
