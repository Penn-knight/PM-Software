"""Check direct pinned runtime dependencies without starting the service."""
import importlib
from pathlib import Path
import sys


def check() -> int:
    failures = []
    for line in (Path(__file__).with_name("requirements.txt")).read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        name, version = line.split("==", 1)
        try:
            actual = importlib.import_module(name).__version__
        except (ImportError, AttributeError) as error:
            failures.append(f"{name}: unavailable ({error})")
            continue
        if actual != version:
            failures.append(f"{name}: expected {version}, found {actual}")
    for failure in failures:
        print(failure, file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(check())
