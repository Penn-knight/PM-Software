"""Parse first-party Python without importing services or opening sockets."""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
paths = sorted((ROOT / "ai-service" / "app").rglob("*.py"))
paths += sorted((ROOT / "ai-service" / "tests").rglob("*.py"))
paths += sorted((ROOT / "ai-service").glob("*.py"))
paths += sorted((ROOT / "scripts").glob("*.py"))
for path in paths:
    ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
print(f"Python syntax: {len(paths)} files passed")
