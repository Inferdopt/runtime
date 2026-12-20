from __future__ import annotations

import io
import itertools
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from module_platform.database.provision import OrgDatabase
from module_platform.manifest.models import Manifest
from module_platform.rights.passes import sign_pass

FIXTURES = Path(__file__).parent / "fixtures"
numbers = itertools.count(1)
REMOVE = object()


# The manifests with some places changed: `(module, "entities.offer.fields.total.type", value)`.
def changed(
    manifests: dict[str, Manifest], changes: list[tuple[str, str, Any]]
) -> dict[str, Manifest]:
    documents = {name: manifest.model_dump(mode="json") for name, manifest in manifests.items()}
    for module, path, value in changes:
        *parents, last = (int(key) if key.isdigit() else key for key in path.split("."))
        node = documents[module]
        for key in parents:
            node = node[key]
        if value is REMOVE:
            del node[last]
        else:
            node[last] = value
    return {name: Manifest.model_validate(document) for name, document in documents.items()}


@dataclass(frozen=True)
class Signed:
    token: str
    id: str | None


class Passes:
    def __init__(self, org: OrgDatabase, owner_conn: psycopg.Connection[dict[str, Any]]) -> None:
        self.org = org
        self.owner_conn = owner_conn

    def sign(self, **claims: Any) -> str:
        return sign_pass(self.org.secret, **{"org": self.org.slug, "ttl_seconds": 300, **claims})

    def system(self) -> Signed:
        return Signed(self.sign(system=True), None)

    def admin(self, name: str = "Admin") -> Signed:
        person = self._person(name, admin=True)
        return Signed(self.sign(person=person, admin=True), person)

    def person(
        self, name: str = "Person", *, positions: tuple[str, ...] = (), teams: tuple[str, ...] = ()
    ) -> Signed:
        person = self._person(name)
        for table, names in (("position", positions), ("team", teams)):
            for each in names:
                self.owner_conn.execute(
                    f"insert into platform.{table} (name) values (%s) on conflict do nothing",
                    (each,),
                )
        self.owner_conn.execute(
            "insert into platform.person_position (person_id, position_id) "
            "select %s, id from platform.position where name = any(%s)",
            (person, list(positions)),
        )
        self.owner_conn.execute(
            "insert into platform.team_member (person_id, team_id) "
            "select %s, id from platform.team where name = any(%s)",
            (person, list(teams)),
        )
        return Signed(self.sign(person=person), person)

    def view_as(self, admin: Signed, person: Signed) -> Signed:
        return Signed(self.sign(person=admin.id, admin=True, view_as=person.id), person.id)

    def _person(self, name: str, *, admin: bool = False) -> str:
        email = f"{name.lower().replace(' ', '.')}.{next(numbers)}@example.test"
        row = self.owner_conn.execute(
            "insert into platform.person (name, email, admin) values (%s, %s, %s) returning id",
            (name, email, admin),
        ).fetchone()
        return str(row["id"])


# A small real picture as a phone or a screenshot tool writes it (uploads of photos are read).
def picture(kind: str = "PNG") -> bytes:
    from PIL import Image

    written = io.BytesIO()
    Image.new("RGB", (40, 30), (200, 80, 40)).save(written, kind)
    return written.getvalue()
