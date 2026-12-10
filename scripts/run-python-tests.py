"""Run the existing AI suite with a bounded deadline; timeouts fail the gate."""
import argparse
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument("--timeout", type=int, default=120)
args = parser.parse_args()
try:
    result = subprocess.run(
        [sys.executable, "-X", "faulthandler", "-m", "unittest", "discover", "-s", "tests", "-v"],
        cwd=Path(__file__).resolve().parents[1] / "ai-service",
        timeout=args.timeout,
        check=False,
    )
except subprocess.TimeoutExpired:
    print(f"AI tests exceeded {args.timeout}s; validation is incomplete.", file=sys.stderr)
    sys.exit(1)
sys.exit(result.returncode)
