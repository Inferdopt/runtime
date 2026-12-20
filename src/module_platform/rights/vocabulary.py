from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import psycopg
from psycopg import sql

from module_platform.manifest.models import EntityRights, Manifest

if TYPE_CHECKING:
    from module_platform.data.session import Session

# The organization's positions are its one vocabulary for who may see and change what. A module
# proposes rights under its own names; these say which position each name stands for.
_FROM_NARROW = ("none", "own", "team", "selected")


# The organization's positions (name -> description) and its aliases, as the system reads them.
@dataclass(frozen=True)
class Known:
    positions: Mapping[str, str] = field(default_factory=dict)
    aliases: Mapping[str, str] = field(default_factory=dict)


def known(session: Session) -> Known:
    positions = session.execute("select name, description from platform.position order by name")
    aliases = session.execute(
        "select a.name, p.name as position from platform.position_alias a "
        "join platform.position p on p.id = a.position_id"
    )
    return Known(
        {row["name"]: row["description"] or "" for row in positions},
        {row["name"].casefold(): row["position"] for row in aliases},
    )


# `aliases` maps a casefolded name to the position it stands for (platform.position_alias).
def standing_for(name: str, positions: Collection[str], aliases: Mapping[str, str]) -> str | None:
    folded = {position.casefold(): position for position in positions}
    return folded.get(name.casefold()) or aliases.get(name.casefold())


# What each name the modules propose rights under stands for, per module: a position of the same
# name (any case), else the position the brief mapped it to. A name that stands for none becomes
# a position of its own when its module was built for this organization (no `origin`) or while
# the organization has no positions yet; a catalog module's other names are left out (None), so
# taking a module never brings a second vocabulary.
def standing(
    manifests: Mapping[str, Manifest], positions: Collection[str], aliases: Mapping[str, str]
) -> dict[str, dict[str, str | None]]:
    brought = {
        name
        for manifest in manifests.values()
        if manifest.origin is None or not positions
        for name in manifest.rights.positions
        if standing_for(name, positions, aliases) is None
    }
    known = {*positions, *brought}
    return {
        module: {name: standing_for(name, known, aliases) for name in manifest.rights.positions}
        for module, manifest in manifests.items()
    }


# The names of a module that the brief has to map: those that stand for no position yet.
def unmapped(
    manifest: Manifest, positions: Collection[str], aliases: Mapping[str, str]
) -> list[str]:
    return sorted(
        name for name in manifest.rights.positions if standing_for(name, positions, aliases) is None
    )


def _width(rule: str) -> int:
    if rule in _FROM_NARROW:
        return _FROM_NARROW.index(rule)
    return len(_FROM_NARROW) + (rule == "all")


# Proposals of two names that stand for one position add up, as grants do for a person who held
# both: the wider rule per side, a field hidden only where both hide it.
def merged(proposals: Iterable[tuple[str, EntityRights]]) -> dict[str, EntityRights]:
    found: dict[str, EntityRights] = {}
    for position, rights in proposals:
        before = found.get(position)
        found[position] = (
            rights
            if before is None
            else EntityRights(
                read=max(before.read, rights.read, key=_width),
                write=max(before.write, rights.write, key=_width),
                **{
                    op: max(
                        getattr(before, op) or before.write,
                        getattr(rights, op) or rights.write,
                        key=_width,
                    )
                    for op in ("create", "delete")
                    if getattr(before, op) or getattr(rights, op)
                },
                hidden=tuple(field for field in before.hidden if field in rights.hidden),
            )
        )
    return found


# Keeps the brief's mapping (a module's name -> the organization's position) before schema sync
# reads it. A target that does not exist yet is a position the brief brings: it is made here.
def remember(owner: psycopg.Connection[Any], mapping: Mapping[str, str]) -> None:
    for name, position in mapping.items():
        if name.casefold() == position.casefold():
            continue
        owner.execute(
            "insert into platform.position (name) select %(position)s where not exists "
            "(select 1 from platform.position where lower(name) = lower(%(position)s))",
            {"position": position},
        )
        owner.execute(
            "insert into platform.position_alias (name, position_id) "
            "select %s, id from platform.position where lower(name) = lower(%s) "
            "on conflict (name) do update set position_id = excluded.position_id",
            (name, position),
        )


# The rules on the entities of modules that left: taken again, a module proposes them anew.
def forget(owner: psycopg.Connection[Any], modules: Collection[str]) -> None:
    for table in ("position_rule", "person_rule"):
        owner.execute(
            sql.SQL("delete from platform.{} where split_part(entity, '.', 1) = any(%s)").format(
                sql.Identifier(table)
            ),
            (list(modules),),
        )
