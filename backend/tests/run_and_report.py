"""Run pytest and save structured JSON results to reports/test_results.json."""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pytest


class ReportPlugin:
    def __init__(self):
        self.tests = []

    def pytest_runtest_logreport(self, report):
        if report.when == "call":
            self.tests.append(
                {
                    "name": report.nodeid.split("::")[-1],
                    "outcome": report.outcome,
                    "duration_ms": round(report.duration * 1000, 1),
                }
            )


def main() -> int:
    backend_dir = Path(__file__).resolve().parents[1]
    reports_dir = backend_dir.parent / "reports"
    reports_dir.mkdir(parents=True, exist_ok=True)

    plugin = ReportPlugin()
    start = time.perf_counter()
    exit_code = pytest.main(["-v", str(backend_dir / "tests" / "test_droneguard.py")], plugins=[plugin])
    elapsed = round(time.perf_counter() - start, 2)

    passed = sum(1 for t in plugin.tests if t["outcome"] == "passed")
    failed = sum(1 for t in plugin.tests if t["outcome"] != "passed")

    payload = {
        "status": "passed" if exit_code == 0 else "failed",
        "passed": passed,
        "failed": failed,
        "total": len(plugin.tests),
        "duration_sec": elapsed,
        "run_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
        "tests": plugin.tests,
    }
    (reports_dir / "test_results.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
