from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict

from module_platform.manifest.models import Manifest


class RateLimit(BaseModel):
    model_config = ConfigDict(extra="ignore")
    requests: int
    per_seconds: int


# The few facts of `connectors/<name>/connector.yaml` (the connectors' files) that people are shown.
class Definition(BaseModel):
    model_config = ConfigDict(extra="ignore")
    connector: str
    title: str
    api_version: str | None = None
    rate_limit: RateLimit | None = None
    skill: bool = False


def definitions(checkout: Path | None) -> dict[str, Definition]:
    files = sorted(checkout.glob("connectors/*/connector.yaml")) if checkout else []
    found = (
        Definition.model_validate(
            yaml.safe_load(file.read_text(encoding="utf-8"))
            | {"skill": file.with_name("SKILL.md").is_file()}
        )
        for file in files
    )
    return {definition.connector: definition for definition in found}


MAILBOX_ACTIONS = {"outlook": "OUTLOOK_SEND_EMAIL", "gmail": "GMAIL_SEND_EMAIL"}


def connectors_in_use(
    manifests: Mapping[str, Manifest], known: Mapping[str, Definition]
) -> list[dict[str, Any]]:
    used: dict[str, list[dict[str, Any]]] = {}
    for module, manifest in manifests.items():
        # a module that mails customers from the acting person's own mailbox offers to link one
        outside = manifest.mail.outside if manifest.mail else None
        if outside is not None and outside.sender == "person":
            for mailbox, action in MAILBOX_ACTIONS.items():
                used.setdefault(mailbox, []).append(
                    {"module": module, "operations": [action], "access": "write",
                     "purpose": outside.purpose}
                )  # fmt: skip
        for connector, use in manifest.connectors.items():
            used.setdefault(connector, []).append(
                {
                    "module": module,
                    "operations": list(use.operations),
                    "access": use.access,
                    "purpose": use.purpose,
                }
            )
    return [
        {
            "connector": name,
            "definition": known[name].model_dump(exclude={"connector"}) if name in known else None,
            "used_by": users,
        }
        for name, users in sorted(used.items())
    ]
