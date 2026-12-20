from __future__ import annotations

import base64
import hashlib
import re
from collections.abc import Callable, Mapping
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image, UnidentifiedImageError
from psycopg.types.json import Jsonb

from module_platform.activity.recorder import record
from module_platform.data.errors import Forbidden, Invalid, NotFound
from module_platform.data.session import Session
from module_platform.data.values import parse, to_json
from module_platform.files import store
from module_platform.files.photos import FORMATS
from module_platform.manifest.loading import module_file
from module_platform.manifest.models import (
    DOCUMENT_KEYS,
    ORGANIZATION_SCOPE,
    ORGANIZATION_SETTINGS,
    Manifest,
    SettingSpec,
)
from module_platform.rights import admin
from module_platform.settings import load_settings

Specs = Mapping[str, SettingSpec]


# Each declared setting with what holds now: the stored value, else the declared default; a
# document's template with its texts and the action that prints it.
def _shown(specs: Specs, values: Mapping[str, Any]) -> list[dict[str, Any]]:
    return [
        {"key": key, **spec.model_dump(exclude={"options", *DOCUMENT_KEYS})}
        | {"value": values[key]}
        | (
            {"options": [option.model_dump(exclude_none=True) for option in spec.options]}
            if spec.options
            else {}
        )
        | ({"texts": list(spec.texts)} if spec.texts else {})
        | ({"print": spec.print, "example": spec.example} if spec.print else {})
        for key, spec in specs.items()
    ]


# Stores what the admin typed, checked like a field of that type; an emptied setting goes back
# to its default.
def _store(session: Session, scope: str, specs: Specs, changes: Mapping[str, Any]) -> None:
    for key, value in changes.items():
        if key not in specs:
            raise Invalid(f"Die Einstellung „{key}“ gibt es hier nicht.", field=key)
        spec = specs[key].as_field()
        parsed = parse(key, spec, value)
        if parsed is None:
            session.execute(
                "delete from platform.setting where scope = %s and key = %s", (scope, key)
            )
            continue
        session.execute(
            "insert into platform.setting (scope, key, value) values (%s, %s, %s) "
            "on conflict (scope, key) do update set value = excluded.value, updated_at = now()",
            (scope, key, Jsonb(to_json(parsed))),
        )


def profile(session: Session) -> dict[str, Any]:
    return {"settings": _shown(ORGANIZATION_SETTINGS, session.organization())}


# The logo is a picture everyone reads and no record holds, so every document may show it: the
# shell uploads it through `POST /api/files` and saves its id here.
_LOGO = """
select 1 from platform.file f
where f.id = %s and f.mime = any(%s) and f.audience = '{"everyone": true}'
    and not exists (select 1 from graph.bound b where b.node = 'document:' || f.id)
"""


def set_profile(session: Session, changes: Mapping[str, Any]) -> dict[str, Any]:
    _store(session, ORGANIZATION_SCOPE, ORGANIZATION_SETTINGS, changes)
    logo = session.organization()["logo"]
    if changes.get("logo") and not session.execute(_LOGO, (logo, list(FORMATS))).fetchone():
        raise Invalid("Als Logo geht ein Bild (PNG oder JPEG), das alle sehen.", field="logo")
    return profile(session)


# The platform's logo, the same in its sidebar and on every document: kept as a picture everyone
# reads, unless it is the logo already (the platform sends it again after every build).
_SAME = "select 1 from platform.file where id = %s and %s in (hash, original)"
_NAMES = {"PNG": "logo.png", "JPEG": "logo.jpg"}


def take_logo(session: Session, content: bytes) -> str:
    current, digest = session.organization()["logo"], hashlib.sha256(content).hexdigest()
    if current and session.execute(_SAME, (current, digest)).fetchone():
        return current
    try:
        with Image.open(BytesIO(content)) as picture:
            name = _NAMES.get(picture.format or "")
    except (UnidentifiedImageError, OSError):
        name = None
    if name is None:
        raise Invalid("Als Logo geht ein Bild (PNG oder JPEG).", field="content")
    kept = store.upload(session, name, BytesIO(content))
    set_profile(session, {"logo": kept["id"]})
    return kept["id"]


_FILE_NAME = "select (select name from platform.file where id = %s) as name"


# A file setting with the organization's own file carries its name (`file_name`).
def _module(session: Session, module: str) -> dict[str, Any]:
    manifest = session.setup.schema.manifests[module]
    values = session.module_settings(module)
    return {
        "module": module,
        "title": manifest.title,
        "settings": [
            shown
            | (
                {"file_name": session.execute(_FILE_NAME, (shown["value"],)).fetchone()["name"]}
                if shown["type"] == "file" and shown["value"]
                else {}
            )
            for shown in _shown(manifest.settings, values)
        ],
    }


# The settings of the modules this person decides: an admin's all, a manager's those of the apps
# they manage (the database holds the same line, 15_auth.sql).
def module_settings(session: Session) -> list[dict[str, Any]]:
    manifests, decided = session.setup.schema.manifests, admin.reach(session)
    return [
        _module(session, name)
        for name, manifest in manifests.items()
        if manifest.settings and decided.covers(f"{name}.")
    ]


# Keeps the changes, effective from the next step that reads `ctx.settings`, and writes what
# changed from what to what into the activity log.
def set_module_settings(
    session: Session, module: str, changes: Mapping[str, Any]
) -> dict[str, Any]:
    manifest = _decided(session, module)
    before = session.module_settings(module)
    _store(session, module, manifest.settings, changes)
    after = session.module_settings(module)
    changed = {
        key: {"before": to_json(before[key]), "after": to_json(after[key])}
        for key in manifest.settings
        if before[key] != after[key]
    }
    if changed:
        labels = ", ".join(manifest.settings[key].label for key in changed)
        record(
            session,
            "settings.changed",
            module=module,
            attrs={"said": f"von „{manifest.title}“ ({labels})", "changes": changed},
        )
    return _module(session, module)


# What a document's template makes of one record with its texts as typed, kept nowhere: the texts
# are stored and the action that prints it runs (`run`) inside a trial taken back whatever
# happens; the PDF it made is read before that. Name and content (base64).
def document_preview(
    session: Session,
    module: str,
    key: str,
    record_id: str,
    texts: Mapping[str, Any],
    run: Callable[[str, str], Mapping[str, Any]],
) -> dict[str, str]:
    manifest = _decided(session, module)
    spec = manifest.settings.get(key)
    if spec is None or not spec.print:
        raise NotFound("Zu dieser Vorlage gibt es keine Vorschau.")
    stray = next((name for name in texts if name not in spec.texts), None)
    if stray is not None:
        raise Invalid(f"„{stray}“ steht nicht in diesem Dokument.", field=stray)
    with session.trial():
        _store(session, module, manifest.settings, texts)
        made = run(spec.print, record_id).get("result")
        if not isinstance(made, Mapping) or made.get("mime") != "application/pdf":
            raise Invalid(f"„{manifest.actions[spec.print].label}“ macht hier kein PDF.")
        file, path = store.find(session, str(made["id"]), quiet=True)
        content = path.read_bytes()
    return {"name": file["name"], "pdf": base64.b64encode(content).decode("ascii")}


# The module's manifest, for someone who decides its settings.
def _decided(session: Session, module: str) -> Manifest:
    manifest = session.setup.schema.manifests.get(module)
    if manifest is None or not manifest.settings:
        raise NotFound("Hier gibt es nichts einzustellen.")
    if not admin.reach(session).covers(f"{module}."):
        raise Forbidden(f"Die Einstellungen von „{manifest.title}“ ändert, wer die App verwaltet.")
    return manifest


_BRACKETS = re.compile(r"\s*\(.*\)$")


# What a file setting uses now, to download, change and upload again: the organization's own
# file, else the one that comes with the module, named after the setting without what its label
# says in brackets („Vorlage Rechnung (Word)“ → „Vorlage Rechnung.docx“). Name, kind and path.
def setting_file(
    session: Session, folder: Path | None, module: str, key: str
) -> tuple[str, str, Path]:
    spec = _decided(session, module).settings.get(key)
    if spec is None or spec.type != "file":
        raise NotFound("Diese Einstellung hat keine Datei.")
    own = session.module_settings(module)[key]
    if own:
        file, path = store.find(session, own)
        return file["name"], file["mime"], path
    bundled = module_file(folder, spec.default) if isinstance(spec.default, str) else None
    if bundled is None:
        raise NotFound("Hier ist noch keine Datei hinterlegt.")
    kind = load_settings().files.kinds.get(bundled.suffix[1:].lower(), "application/octet-stream")
    return f"{_BRACKETS.sub('', spec.label)}{bundled.suffix}", kind, bundled
