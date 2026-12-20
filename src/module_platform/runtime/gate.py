from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable
from pathlib import Path

import psycopg
import yaml

from module_platform.database.sync import SyncError
from module_platform.manifest.loading import load_modules
from module_platform.settings import load_settings
from module_platform.spec import apply
from module_platform.spec.models import Document

log = logging.getLogger("gate")


# The gate of a workload: the one process that holds the owner's role of the organization's
# database, which app code never sees. It applies the organization's spec at its start and with
# every new generation (spec/apply.py): people, aliases, settings and the schema of the modules in
# RUNTIME_PACKAGE. The spec is the file RUNTIME_SPEC names.
def main() -> None:
    logging.basicConfig(level=logging.INFO)
    spec, dsn, package = (
        os.environ[name] for name in ("RUNTIME_SPEC", "RUNTIME_OWNER_DSN", "RUNTIME_PACKAGE")
    )
    follow(lambda: read(Path(spec)), dsn, Path(package))


def read(file: Path) -> Document:
    return Document.model_validate(yaml.safe_load(file.read_text(encoding="utf-8")))


# Applies the spec `asked` answers, now (unless the caller has `applied` that generation already)
# and whenever its generation is another than the one applied last, until `going` says to stop;
# `done` hears each spec once it is applied. A spec that cannot be read or applied is logged and
# asked for again: what was applied before keeps running.
def follow(
    asked: Callable[[], Document],
    owner_dsn: str,
    package: Path,
    going: Callable[[], bool] = lambda: True,
    applied: int | None = None,
    done: Callable[[Document], None] | None = None,
) -> None:
    while going():
        try:
            document = asked()
            if document.metadata.generation != applied:
                applied = settle(document, owner_dsn, package)
                if done:
                    done(document)
        except (OSError, ValueError, yaml.YAMLError, psycopg.Error, SyncError):
            log.exception("the spec could not be applied; it is tried again")
        time.sleep(load_settings().runtime.spec_poll_seconds)


def settle(document: Document, owner_dsn: str, package: Path) -> int:
    name, generation = document.metadata.name, document.metadata.generation
    with psycopg.connect(owner_dsn, autocommit=True) as owner:
        synced = apply.spec(owner, document, load_modules(package))
    log.info("generation %s of %s is applied (%s schema changes)", generation, name, len(synced))
    return generation


if __name__ == "__main__":
    main()
