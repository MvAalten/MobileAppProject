"""Download the exercise source files once, during development.

Needs network. Not run by the app or by make check.

    make refdata-exercises-download

Writes tools/refdata/exercises/raw/ after checking each file's SHA-256 against source.py. Nothing is
written if a check fails. Afterwards run `make refdata-exercises` (offline) to rebuild the seed, and
commit the raw files and the seed together.
"""

import hashlib
import os
import sys
import urllib.request
from pathlib import Path

from source import SOURCE_BASE_URL, SOURCE_FILES

RAW_DIR = Path(__file__).resolve().parent / "raw"
TIMEOUT_SECONDS = 60


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "refdata-download"})
    with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
        return response.read()


def main() -> int:
    downloaded: dict[str, bytes] = {}
    for name, url_path, expected in SOURCE_FILES:
        url = f"{SOURCE_BASE_URL}/{url_path}"
        data = fetch(url)
        actual = hashlib.sha256(data).hexdigest()
        if actual != expected:
            print(
                f"error: {url} has SHA-256 {actual}, expected {expected}. Nothing was written. "
                "If the upstream change is intended, update source.py deliberately.",
                file=sys.stderr,
            )
            return 1
        downloaded[name] = data

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for name, data in downloaded.items():
        target = RAW_DIR / name
        temp = target.with_name(target.name + ".tmp")
        temp.write_bytes(data)
        os.replace(temp, target)
        print(f"wrote {target} ({len(data)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
