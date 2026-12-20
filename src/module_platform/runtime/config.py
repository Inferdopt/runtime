from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

# Every answer of a runtime names its slot here, so core tells it from an answer of something in
# between (an Ingress without a ready pod answers 503 itself).
SLOT_HEADER = "x-runtime-slot"


@dataclass(frozen=True)
class RuntimeConfig:
    organization: str
    organization_name: str
    dsn: str
    package: Path
    slot: str
    slot_role: Literal["live", "draft"]
    public_url: str
    system_pass: str
    host: str = "127.0.0.1"
    port: int = 0
    # a socket core bound for the web process (local slots), instead of binding host and port
    socket: int | None = None
    connector_skills: Path | None = None
    files: Path | None = None
    # `movable` only in the runtime of the checks of a preview: its calendar can be moved to a day
    clock: Literal["fixed", "movable"] = "fixed"
    # core's door to the web, connectors, file reading and mail (core/outside.py), and the token
    # that names this slot there; without them nothing leaves the runtime
    core_url: str | None = None
    outside_token: str | None = None

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> RuntimeConfig:
        if folder := env.get("RUNTIME_SECRETS"):
            env = {**env, **_secret_files(Path(folder))}
        missing = [name for name in REQUIRED if not env.get(name)]
        if missing:
            raise SystemExit(f"The runtime needs these environment variables: {', '.join(missing)}")
        if env["RUNTIME_SLOT_ROLE"] not in ("live", "draft"):
            raise SystemExit("RUNTIME_SLOT_ROLE must be `live` or `draft`")
        clock = env.get("RUNTIME_CLOCK", cls.clock)
        if clock not in ("fixed", "movable"):
            raise SystemExit("RUNTIME_CLOCK must be `fixed` or `movable`")
        skills, files = env.get("RUNTIME_CONNECTOR_SKILLS"), env.get("RUNTIME_FILES")
        return cls(
            organization=env["RUNTIME_ORGANIZATION"],
            organization_name=env["RUNTIME_ORGANIZATION_NAME"],
            dsn=env["RUNTIME_DSN"],
            package=Path(env["RUNTIME_PACKAGE"]),
            slot=env["RUNTIME_SLOT"],
            slot_role=env["RUNTIME_SLOT_ROLE"],
            public_url=env["RUNTIME_PUBLIC_URL"].rstrip("/"),
            system_pass=env["RUNTIME_SYSTEM_PASS"],
            host=env.get("RUNTIME_HOST", cls.host),
            port=int(env.get("RUNTIME_PORT", cls.port)),
            socket=int(env["RUNTIME_SOCKET"]) if env.get("RUNTIME_SOCKET") else None,
            connector_skills=Path(skills) if skills else None,
            files=Path(files) if files else None,
            clock=clock,
            core_url=env.get("RUNTIME_CORE_URL"),
            outside_token=env.get("RUNTIME_OUTSIDE_TOKEN"),
        )


# In a pod the secrets are files in the folder RUNTIME_SECRETS names, never variables: whatever a
# process inherits, every program it starts sees too. Local processes get them as variables.
SECRET_FILES = {
    "RUNTIME_DSN": "dsn",
    "RUNTIME_SYSTEM_PASS": "system-pass",
    "RUNTIME_OUTSIDE_TOKEN": "outside-token",
}


def _secret_files(folder: Path) -> dict[str, str]:
    return {
        variable: (folder / name).read_text().strip()
        for variable, name in SECRET_FILES.items()
        if (folder / name).is_file()
    }


REQUIRED = (
    "RUNTIME_ORGANIZATION",
    "RUNTIME_ORGANIZATION_NAME",
    "RUNTIME_DSN",
    "RUNTIME_PACKAGE",
    "RUNTIME_SLOT",
    "RUNTIME_SLOT_ROLE",
    "RUNTIME_PUBLIC_URL",
    "RUNTIME_SYSTEM_PASS",
)
