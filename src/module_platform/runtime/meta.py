from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import TYPE_CHECKING, Any

from psycopg import sql

from module_platform.data.schema import SYSTEM_FIELDS, EntityInfo
from module_platform.data.session import Session
from module_platform.data.values import label
from module_platform.manifest.entities import entity_key
from module_platform.manifest.models import (
    Action,
    Entity,
    FieldSpec,
    ListScreen,
    Manifest,
    RecordScreen,
    Section,
    is_word,
    param_named,
    set_expression,
    sort_fields,
)
from module_platform.manifest.order import work_order
from module_platform.modules.registry import LoadedModule
from module_platform.rights.admin import reach

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

DERIVED_COLUMNS = 6
_POSITIONS = """
array(select o.name from platform.position o
      join platform.person_position held on held.position_id = o.id
      where held.person_id = auth.person() order by o.name)
"""
Visible = Mapping[str, Mapping[str, FieldSpec]]


def meta(runtime: Runtime, session: Session) -> dict[str, Any]:
    config = runtime.config
    modules: dict[str, Any] = {}
    groups: dict[str, list[dict[str, str]]] = {}
    decided = reach(session)
    session.know_access(session.setup.schema.entities.values())
    loaded_modules = runtime.registry.modules
    manifests = {
        name: loaded.manifest for name, loaded in loaded_modules.items() if loaded.manifest
    }
    positions, filled = _held(session)
    # in the order of the work, so a sidebar group reads like the day runs: orders, plan, material
    ordered = [*work_order(manifests), *(name for name in loaded_modules if name not in manifests)]
    for name in ordered:
        loaded = loaded_modules[name]
        described = _module(session, loaded)
        navigation = described.pop("navigation")
        shut = not session.opens(name)
        if shut:
            described, navigation = _closed(described), []
        for group, items in navigation:
            groups.setdefault(group, []).extend({"module": name, **item} for item in items)
        # a module whose declared navigation leaves this person nothing has no place in the
        # sidebar; the shell lists only modules without navigation by their screens
        if shut or (
            loaded.manifest and loaded.manifest.navigation and not any(i for _, i in navigation)
        ):
            described["unlisted"] = True
        # whether this person changes the module's settings: admins, and who manages its app
        configurable = bool(loaded.manifest and loaded.manifest.settings)
        modules[name] = described | {
            "settings": configurable and decided.covers(f"{name}."),
            "has_records": filled.get(name, False),
        }
    person = session.person or {"id": None, "name": None, "email": None}
    return {
        "organization": {
            "slug": config.organization,
            "name": session.organization()["name"] or config.organization_name,
        },
        "me": {**person, "admin": session.admin, "positions": positions, "view_as": session.viewer},
        "slot": {
            "name": config.slot,
            "role": config.slot_role,
            "package": runtime.registry.package,
        },
        "navigation": [
            {"group": group, "items": items} for group, items in groups.items() if items
        ],
        "modules": modules,
    }


# The positions this person holds, and per module whether they read a record of one of its
# top-level entities (the shell shows examples where they read none): one statement for all.
def _held(session: Session) -> tuple[list[str], dict[str, bool]]:
    tops: dict[str, list[EntityInfo]] = {}
    for info in session.setup.schema.entities.values():
        if not info.spec.parent and session.access(info).read:
            tops.setdefault(info.module, []).append(info)
    filled = sql.SQL(", ").join(
        sql.SQL(" OR ").join(sql.SQL("exists (select from {})").format(i.table) for i in infos)
        for infos in tops.values()
    )
    found = session.execute(
        sql.SQL("select {} as positions, array[{}]::bool[] as filled").format(
            sql.SQL(_POSITIONS), filled
        )
    ).fetchone()
    return found["positions"], dict(zip(tops, found["filled"], strict=True))


def _module(session: Session, loaded: LoadedModule) -> dict[str, Any]:
    manifest = loaded.manifest
    if manifest is None or loaded.state != "ok":
        return _unavailable(session, loaded)
    schema = session.setup.schema
    infos = {name: schema.entities[f"{manifest.module}.{name}"] for name in manifest.entities}
    visible = visible_fields(session, manifest)
    printed = {spec.print for spec in manifest.settings.values() if spec.print}
    screens = _screens(manifest, visible)
    # a record of only readonly fields comes from module code: offering to add one would answer 422
    added = {
        name: session.access(infos[name]).create and any(map(_typed, fields.values()))
        for name, fields in visible.items()
    }
    return {
        "title": manifest.title,
        "description": manifest.description,
        "version": manifest.version,
        "icon": manifest.icon,
        "accent": manifest.accent,
        "state": "ok",
        "entities": {
            name: {
                "label": manifest.entities[name].label.model_dump(),
                "parent": manifest.entities[name].parent,
                "list_screen": _first(screens, "list", name),
                "record_screen": _first(screens, "record", name),
                "titled_by": [field for field in infos[name].title_fields if field in fields],
                "can": {
                    "read": session.access(infos[name]).read,
                    "create": added[name],
                    # some records may be changed; which ones the database says per row (`_can`)
                    "update": session.access(infos[name]).write,
                },
                "fields": {f: _field(manifest.module, f, spec) for f, spec in fields.items()},
                # a file can be imported here (exchange/imports.py) by whoever may add records
                **({"import": True} if manifest.entities[name].importing and added[name] else {}),
            }
            for name, fields in visible.items()
        },
        "actions": {
            name: {
                "label": action.label,
                "entity": action.entity,
                "confirm": action.confirm,
                "set": _constants(infos.get(action.entity), action),
                "params": {
                    p: _field(manifest.module, p, spec) for p, spec in action.params.items()
                },
            }
            | ({"preview": True} if action.preview else {})
            # the params its preview reads: the dialog asks it again when one of them changes
            | (
                {"preview_with": list(manifest.actions[action.preview].params)}
                if action.preview and manifest.actions[action.preview].params
                else {}
            )
            # it makes a document from one of the module's templates: offered for download too
            | ({"document": True} if name in printed else {})
            for name, action in manifest.actions.items()
            if not action.internal
            and (action.entity is None or action.entity in visible)
            and session.among(manifest.module, action.positions)
        },
        "screens": screens,
        "exports": _exports(session, manifest),
        "navigation": _navigation(
            session, manifest, screens, lambda entity: session.access(infos[entity]).read
        ),
    }


# The files in a declared layout this person can make: for a record of `by` (an entity of the
# module), or for the list of `entity`; only where they may read those records.
def _exports(session: Session, manifest: Manifest) -> dict[str, dict[str, Any]]:
    def reads(entity: str) -> bool:
        return session.access(session.setup.schema.entity(f"{manifest.module}.{entity}")).read

    shown = {}
    for name, layout in manifest.exports.items():
        spec = manifest.entities[layout.entity].fields.get(layout.by or "")
        parent = manifest.entities[layout.entity].parent
        target = (spec.to if spec else parent) if layout.by else None
        target = target.removeprefix(f"{manifest.module}.") if target else None
        if reads(layout.entity) and (target is None or reads(target)):
            shown[name] = {
                "label": layout.label,
                "entity": layout.entity,
                "for": target,
                "format": layout.format,
            }
    return shown


# The entities of a module with the fields this person sees. Everyone signed in opens every
# module and its screens; which records fill them is the database's to say (`can.read` tells the
# shell that there are none to show), and a field a position hides is left out.
def visible_fields(session: Session, manifest: Manifest) -> dict[str, dict[str, FieldSpec]]:
    infos = {
        name: session.setup.schema.entity(f"{manifest.module}.{name}") for name in manifest.entities
    }
    access = {name: session.access(info) for name, info in infos.items()}
    return {
        name: {
            field: spec for field, spec in info.fields.items() if field not in access[name].hidden
        }
        for name, info in infos.items()
    }


# Whether a dashboard's tile, chart or list (dumped) shows to this person: its entity and every
# field it filters, counts, splits or draws a cashflow's sides or a combo's line by is visible.
def readable(part: Mapping[str, Any], visible: Visible) -> bool:
    fields = visible.get(part["entity"], {})
    line = part.get("line") or {}
    used = [
        *part["where"],
        *part.get("income", {}),
        *part.get("expense", {}),
        *line.get("where", {}),
        *(name for name in (*map(part.get, ("field", "by", "split")), line.get("field")) if name),
    ]
    return part["entity"] in visible and len(_kept(used, fields)) == len(used)


# A module the organization's admins did not open to this person: no place in the sidebar, and no
# page of its records to lead to, so a reference to one reads as text. Its records stay what the
# data rights say, for the other modules' screens that show them.
def _closed(described: dict[str, Any]) -> dict[str, Any]:
    entities = {
        name: entity | {"list_screen": None, "record_screen": None}
        for name, entity in described["entities"].items()
    }
    return described | {"closed": True, "entities": entities}


# A module that did not load is shown with nothing in it, like every module, to everyone; why
# it did not load only to admins.
def _unavailable(session: Session, loaded: LoadedModule) -> dict[str, Any]:
    manifest = loaded.manifest
    return {
        "title": manifest.title if manifest else loaded.name,
        "description": manifest.description if manifest else "",
        "version": manifest.version if manifest else None,
        "state": "unavailable",
        **({"reason": loaded.reason} if session.admin else {}),
        "entities": {},
        "actions": {},
        "screens": {},
        "exports": {},
        "navigation": _navigation(session, manifest, None, lambda entity: True),
    }


# What an action sets to a fixed value; `now`, `today`, `me` and an expression are only known
# when it runs.
def _constants(info: EntityInfo | None, action: Action) -> dict[str, Any]:
    return {
        name: value
        for name, value in action.set.items()
        if info
        and not is_word(info.columns[name].type, value)
        and not param_named(value)
        and not set_expression(info.columns[name], value)
    }


def _typed(spec: FieldSpec) -> bool:
    return not (spec.auto or spec.computed or spec.readonly)


def _field(module: str, name: str, spec: FieldSpec) -> dict[str, Any]:
    optional = {
        "required": spec.required,
        "readonly": not _typed(spec),
        "to": entity_key(module, spec.to) if spec.to else None,
        "default": spec.default,
        "options": [option.model_dump(exclude_none=True) for option in spec.options],
        "help": spec.help,
        "sensitivity": spec.sensitivity,
        "images": spec.images,
        # the shell works it out while a form is typed; the database's column stays what counts
        "formula": spec.formula,
        "decimals": spec.decimals,
        "snap": spec.snap,
        "look": spec.look,
        "dates": list(spec.dates) if spec.dates else None,
        "match": dict(spec.match) or None,
        "where": dict(spec.where) or None,
    }
    return {"type": spec.type, "label": label(name, spec)} | {
        key: value
        for key, value in optional.items()
        if value is not None and value is not False and value != []
    }


def _first(screens: Mapping[str, Mapping[str, Any]], kind: str, entity: str) -> str | None:
    found = (i for i, s in screens.items() if s["kind"] == kind and s.get("entity") == entity)
    return next(found, None)


# The manifest's navigation as this person gets it, per sidebar group: without the entries and
# items whose `positions` they are not among, the screens they do not get and the screens that
# read nothing they may read. An item of a further entry (`more`) names that entry's title as
# `entry`. `screens` is None for a module that did not load, whose entries stay so that the shell
# can say so.
def _navigation(
    session: Session,
    manifest: Manifest | None,
    screens: Mapping[str, Any] | None,
    reads: Callable[[str], bool],
) -> list[tuple[str, list[dict[str, Any]]]]:
    if manifest is None or manifest.navigation is None:
        return [("", [])]
    navigation, module = manifest.navigation, manifest.module
    entries = [(navigation.group, None, navigation.items)] + [
        (entry.group, entry.title, entry.items if session.among(module, entry.positions) else ())
        for entry in navigation.more
    ]
    return [
        (
            group,
            [
                item.model_dump(exclude={"positions"}, exclude_none=True)
                | ({"entry": title} if title else {})
                for item in items
                if session.among(module, item.positions)
                and (
                    screens is None
                    or (item.screen in screens and not _reads_nothing(screens[item.screen], reads))
                )
            ],
        )
        for group, title, items in entries
    ]


# Whether a screen shows nothing this person may read (the shell's `readsNothing`): its entity, or
# every part of a dashboard; a table or custom screen's route applies the rights itself.
def _reads_nothing(screen: Mapping[str, Any], reads: Callable[[str], bool]) -> bool:
    if "entity" in screen:
        return not reads(screen["entity"])
    parts = [*screen.get("tiles", ()), *screen.get("charts", ()), *screen.get("lists", ())]
    return (
        screen["kind"] == "dashboard" and bool(parts) and not any(reads(p["entity"]) for p in parts)
    )


# The manifest's screens with defaults filled in, plus a list and a record screen for every
# top-level entity that has none, cut down to what this person may see.
def _screens(manifest: Manifest, visible: Visible) -> dict[str, dict[str, Any]]:
    declared = {name: screen.model_dump() for name, screen in manifest.screens.items()}
    for name, entity in manifest.entities.items():
        if entity.parent:
            continue
        for kind, derive in (("list", _derived_list), ("record", _derived_record)):
            if not _first(declared, kind, name):
                declared.setdefault(f"{name}_{kind}", derive(manifest, name, entity).model_dump())
    shown = {
        name: _SHOW[screen["kind"]](manifest, screen, visible) for name, screen in declared.items()
    }
    return {name: screen for name, screen in shown.items() if screen}


# A list screen by its name as meta gives it: declared, or the one derived for a top-level entity
# that declares none (`<entity>_list`); None for any other name.
def list_screen(manifest: Manifest, name: str) -> ListScreen | None:
    declared = manifest.screens.get(name)
    if declared is not None:
        return declared if declared.kind == "list" else None
    entity_name = name.removesuffix("_list")
    entity = manifest.entities.get(entity_name)
    if entity is None or entity.parent or name == entity_name:
        return None
    dumped = {n: screen.model_dump() for n, screen in manifest.screens.items()}
    return (
        None
        if _first(dumped, "list", entity_name)
        else _derived_list(manifest, entity_name, entity)
    )


def _columns(entity: Entity) -> tuple[str, ...]:
    short = [name for name, spec in entity.fields.items() if spec.type != "longtext"]
    return tuple(short or entity.fields)[:DERIVED_COLUMNS]


def _derived_list(manifest: Manifest, name: str, entity: Entity) -> ListScreen:
    choices = [field for field, spec in entity.fields.items() if spec.type == "choice"]
    return ListScreen(kind="list", entity=name, columns=_columns(entity), filters=tuple(choices))


def _derived_record(manifest: Manifest, name: str, entity: Entity) -> RecordScreen:
    children = {n: e for n, e in manifest.entities.items() if e.parent == name}
    sections = [
        Section(title=entity.label.one, fields=tuple(entity.fields)),
        *(
            Section(title=child.label.many, children=child_name, columns=_columns(child))
            for child_name, child in children.items()
        ),
    ]
    return RecordScreen(kind="record", entity=name, sections=tuple(sections))


def _kept(names: Iterable[str], fields: Mapping[str, FieldSpec]) -> list[str]:
    return [name for name in names if name in fields or name in SYSTEM_FIELDS or name == "id"]


# A field a screen names for one part, or None when the person does not see it.
def _seen(name: str | None, fields: Mapping[str, FieldSpec]) -> str | None:
    return name if name in fields else None


def _list(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    columns = _kept(screen["columns"], fields or {})
    if fields is None or not columns or len(_kept(screen["where"], fields)) < len(screen["where"]):
        return None
    card = screen.get("card")
    return screen | {
        "title": screen["title"] or manifest.entities[screen["entity"]].label.many,
        "columns": columns,
        "search": _kept(screen["search"], fields),
        "filters": _kept(screen["filters"], fields),
        "totals": _kept(screen["totals"], fields),
        "group_by": _seen(screen["group_by"], fields),
        # a gallery whose card title the role does not see is drawn as rows
        "card": {part: name if name in fields else None for part, name in card.items()}
        if card and card["title"] in fields
        else None,
    }


def _record(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    if screen["entity"] not in visible:
        return None
    sections = [
        section
        | {
            "fields": _kept(section["fields"], visible[screen["entity"]]),
            "columns": _kept(section["columns"], visible.get(section["children"], {})),
            "check": _seen(section["check"], visible.get(section["children"], {})),
        }
        for section in screen["sections"]
    ]
    sections = [s for s in sections if s["fields"] or s["columns"] or s["component"] or s["photos"]]
    title = manifest.entities[screen["entity"]].label.one
    own = visible[screen["entity"]]
    header = screen["header"] and {
        "badge": screen["header"]["badge"] if screen["header"]["badge"] in own else None,
        "fields": _kept(screen["header"]["fields"], own),
        "stages": _seen(screen["header"]["stages"], own),
    }
    # another module's records are shown with the columns the person may see there
    related = [
        part | {"columns": _kept(part["columns"], visible.get(part["entity"], {}))}
        if "." not in part["entity"]
        else part
        for part in screen["related"]
    ]
    shown = {"title": title, "sections": sections, "header": header, "related": related}
    return screen | shown if sections else None


def _board(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    card = screen["card"]
    if fields is None or len(_kept([screen["group_by"], card["title"]], fields)) < 2:
        return None
    return screen | {
        "title": screen["title"] or manifest.entities[screen["entity"]].label.many,
        "card": {part: name if name in fields else None for part, name in card.items()},
    }


def _dashboard(
    manifest: Manifest, screen: dict[str, Any], visible: Visible
) -> dict[str, Any] | None:
    declared = screen["sections"] or [
        {"title": None, **{key: screen[key] for key in ("tiles", "charts", "lists")}}
    ]
    sections = [
        {
            "title": section["title"],
            "tiles": [tile for tile in section["tiles"] if readable(tile, visible)],
            "charts": [chart for chart in section["charts"] if readable(chart, visible)],
            "lists": [
                part | {"columns": columns}
                for part in section["lists"]
                if readable(part, visible)
                and (columns := _kept(part["columns"], visible[part["entity"]]))
            ],
        }
        for section in declared
    ]
    sections = [s for s in sections if s["tiles"] or s["charts"] or s["lists"]]
    if not sections:
        return None
    title = screen["title"] or manifest.title
    # every part also under `tiles`, `charts` and `lists`, in the order of the sections
    every = {
        key: [part for s in sections for part in s[key]] for key in ("tiles", "charts", "lists")
    }
    return screen | {"title": title, "sections": sections, **every}


def _calendar(
    manifest: Manifest, screen: dict[str, Any], visible: Visible
) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    dates = [screen["start"], *([screen["end"]] if screen["end"] else [])]
    if fields is None or len(_kept([*dates, *screen["where"]], fields)) < len(dates) + len(
        screen["where"]
    ):
        return None
    shown = {
        key: screen[key] if screen[key] in fields else None for key in ("group_by", "color_by")
    }
    return (
        screen
        | shown
        | {"title": screen["title"] or manifest.entities[screen["entity"]].label.many}
    )


def _grid(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    used = [screen["rows"], screen["date"], *filter(None, [screen["value"]["field"]])]
    used += screen["where"]
    if fields is None or len(_kept(used, fields)) < len(used):
        return None
    return screen | {"title": screen["title"] or manifest.entities[screen["entity"]].label.many}


def _tree(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    columns = _kept(screen["columns"], fields or {})
    used = [screen["parent"], *screen["where"]]
    if fields is None or not columns or len(_kept(used, fields)) < len(used):
        return None
    title = screen["title"] or manifest.entities[screen["entity"]].label.many
    return screen | {"title": title, "columns": columns}


def _map(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    fields = visible.get(screen["entity"])
    used = [screen["lat"], screen["lng"], *screen["where"]]
    if fields is None or len(_kept(used, fields)) < len(used):
        return None
    shown = {key: _seen(screen[key], fields) for key in ("label", "color_by")}
    title = screen["title"] or manifest.entities[screen["entity"]].label.many
    return screen | shown | {"title": title, "fields": _kept(screen["fields"], fields)}


# A canvas page keeps the places whose records the person may read with every field they are
# filtered, sorted and added up by; a table or form keeps the fields the person sees.
def _canvas(manifest: Manifest, screen: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    places = [shown for place in screen["places"] if (shown := _place(place, visible))]
    return screen | {"places": places} if places or not screen["places"] else None


def _place(place: dict[str, Any], visible: Visible) -> dict[str, Any] | None:
    data = place["data"]
    if data is None:
        return place
    fields = visible.get(data["source"])
    figures = [data["metric"] or {}, data["line"] or {}]
    sort = sort_fields(data["sort"]) if data["sort"] else []
    split = data["split"] if data["split"] != "sign" else None
    named = [*(figure.get("field") for figure in figures), data["group_by"], split]
    used = [*data["filter"], *sort, *filter(None, named)]
    shown = _kept(data["fields"], fields or {})
    if fields is None or len(_kept(used, fields)) < len(used) or (data["fields"] and not shown):
        return None
    return place | {"data": data | {"fields": shown}}


_SHOW = {
    "list": _list,
    "record": _record,
    "board": _board,
    "dashboard": _dashboard,
    "calendar": _calendar,
    # rows a module route works out: whoever sees the module sees the screen, the route the rows
    "table": lambda manifest, screen, visible: screen,
    "grid": _grid,
    "tree": _tree,
    "map": _map,
    "custom": lambda manifest, screen, visible: screen,
    "canvas": _canvas,
}
