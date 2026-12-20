from __future__ import annotations

import os
import subprocess
import sys

import pytest


@pytest.mark.parametrize("named_root", [False, True])
def test_a_modules_own_tests_run_with_the_plugin(package, admin_dsn, named_root):
    command = [
        sys.executable,
        "-m",
        "pytest",
        "-p",
        "module_platform.sdk.testing",
        "-q",
        "-p",
        "no:cacheprovider",
    ]
    command += ["--modules-root", str(package)] if named_root else []
    done = subprocess.run(
        [
            *command,
            "modules/visits/tests" if not named_root else str(package / "modules/visits/tests"),
        ],
        cwd=package if not named_root else package.parent,
        env={**os.environ, "MODULE_PLATFORM_ADMIN_DSN": admin_dsn, "PYTHONDONTWRITEBYTECODE": "1"},
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    assert "5 passed" in done.stdout
    assert not list(package.rglob("__pycache__"))
