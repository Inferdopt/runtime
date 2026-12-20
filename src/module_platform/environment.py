from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

# Processes that run module code (runtimes, module tests, the build and tests of module screens)
# start with what they need to run and nothing else: core's own configuration and every key to an
# outside system stay out.
INHERITED = ("PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR")

# Every secret core reads. In a deployment each is a file named like it in the folder
# MODULE_PLATFORM_SECRETS names, never a variable: whatever core's environment holds, every
# process it starts (an agent's CLI, git, pg_dump) inherits. On a developer's machine, without
# that folder, they come from the environment (.env).
SECRETS_FOLDER = "MODULE_PLATFORM_SECRETS"
SECRETS = (
    "MODULE_PLATFORM_ADMIN_DSN",
    "MODULE_PLATFORM_OPERATOR_KEY",
    "MODULE_PLATFORM_SERVICE_TOKEN",
    "MODEL_GATEWAY_KEY",
    "APPS_MODEL_GATEWAY_KEY",
    "PLATFORM_PUBLIC_KEY",
    "MODULES_SERVICE_TOKEN",
    "CONNECTORS_APP_KEY",
    "CONNECTORS_FACTORY_TOKEN",
    "CLOUDFLARE_EMAIL_TOKEN",
)


def clean_environment() -> dict[str, str]:
    return {name: os.environ[name] for name in INHERITED if name in os.environ}


def secrets(environment: Mapping[str, str] = os.environ) -> dict[str, str]:
    folder = environment.get(SECRETS_FOLDER)
    if not folder:
        return {name: environment[name] for name in SECRETS if environment.get(name)}
    doubled = [name for name in SECRETS if name in environment]
    if doubled:
        raise SystemExit(
            f"{', '.join(doubled)} must not be in the environment: secrets come as files from "
            f"{folder} ({SECRETS_FOLDER}), and every process core starts inherits its environment."
        )
    read = {name: (Path(folder) / name) for name in SECRETS}
    found = {name: file.read_text().strip() for name, file in read.items() if file.is_file()}
    return {name: value for name, value in found.items() if value}
