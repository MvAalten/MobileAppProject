"""Pinned upstream source for the exercise library.

See docs/decisions.md, "Ticket: exercise library seed".

free-exercise-db (https://github.com/yuhonas/free-exercise-db) is released under The Unlicense
(public domain, see raw/LICENSE). Its exercise data is pinned to one commit, and the SHA-256 of each
file is checked, both when downloading and when building the seed, so an upstream change can only
get in through a deliberate edit of this file.
"""

SOURCE_NAME = "free-exercise-db"
SOURCE_LICENSE = "Unlicense"
SOURCE_COMMIT = "a304abf2afcf2d2e89db658431f2a1ae52b5ebf1"
SOURCE_BASE_URL = f"https://raw.githubusercontent.com/yuhonas/free-exercise-db/{SOURCE_COMMIT}"

# (path in the repo, URL path, SHA-256)
SOURCE_FILES = (
    (
        "free-exercise-db-exercises.json",
        "dist/exercises.json",
        "92bc8e1dc8f083023edfdf3e10eae7e829e9f64d3d3631d7d268b438b38dc248",
    ),
    (
        "LICENSE",
        "LICENSE",
        "6b0382b16279f26ff69014300541967a356a666eb0b91b422f6862f6b7dad17e",
    ),
)
