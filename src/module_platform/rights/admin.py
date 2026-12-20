from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from itertools import groupby
from typing import Any
from uuid import UUID

from psycopg.types.json import Jsonb

from module_platform.data.errors import Forbidden, InUse, Invalid, NotFound
from module_platform.data.records import Records, titles
from module_platform.data.schema import Schema
from module_platform.data.session import Session
from module_platform.manifest.order import work_order
from module_platform.rights.model import Rule, allowed_rules, check_rule, rule_text, ruled_entity

Subject = tuple[str, str, str]  # kind (person, position, team), id, name
NONE = Rule(read="none", write="none")
# Grants that come from no rule: everything (an admin, the manager of the module's app), and the
# records an admin chose for the person.
_ALL = {
    "from": "",
    "name": None,
    "read": "all",
    "write": "all",
    "create": "all",
    "delete": "all",
    "hidden": [],
}
_CHOSEN = _ALL | {
    "from": "selection",
    "read": "selected",
    "write": "none",
    "create": "none",
    "delete": "none",
}
# what a rule holds, as it is stored and sent: `create` and `delete` are null while they follow
# `write`
_KEYS = ("read", "write", "create", "delete", "hidden")
ADMINS_ONLY = "Das können nur Admins."
NOT_YOURS = "Die Rechte für {many} bestimmt, wer die App verwaltet, aus der sie kommen."
BEYOND = (
    "Wer die Rolle „{name}“ hat, sieht auch Daten aus Apps, die du nicht verwaltest. Diese Rolle "
    "vergeben, entziehen und ändern können nur Admins."
)
_REACH = (
    "select auth.managed_modules() as modules, "
    "array(select unnest(auth.unreachable_positions())::text) as beyond"
)


# What someone who manages apps but is no admin may decide: the rights on the records of those
# apps' modules, and positions that grant nothing elsewhere. The database holds the same line
# (15_auth.sql); asking first gives a sentence instead of a refusal without words.
@dataclass(frozen=True)
class Reach:
    modules: frozenset[str] | None  # None: an admin, who decides everything
    beyond: frozenset[str] = frozenset()  # ids of positions that grant outside `modules`

    def covers(self, key: str) -> bool:
        return self.modules is None or key.partition(".")[0] in self.modules


def reach(session: Session) -> Reach:
    if session.admin or session.system:
        return Reach(None)
    found = session.execute(_REACH).fetchone()
    return Reach(frozenset(found["modules"]), frozenset(found["beyond"]))


def _settable(session: Session, schema: Schema, key: str) -> None:
    if not reach(session).covers(key):
        raise Forbidden(NOT_YOURS.format(many=ruled_entity(schema, key).spec.label.many))


def _within(session: Session, positions: Sequence[Mapping[str, Any]]) -> None:
    beyond = [each for each in positions if each["id"] in reach(session).beyond]
    if beyond:
        raise Forbidden(BEYOND.format(name=beyond[0]["name"]))


_PEOPLE = """
select p.id::text, p.name, p.email, p.active,
       p.admin or (p.id = (select auth.person()) and (select auth.is_admin())) as admin,
       array(select o.name from platform.person_position h
             join platform.position o on o.id = h.position_id
             where h.person_id = p.id order by o.name) as positions,
       array(select t.name from platform.team_member m join platform.team t on t.id = m.team_id
             where m.person_id = p.id order by t.name) as teams,
       array(select m.app from platform.app_manager m where m.person_id = p.id
             order by m.app) as manages,
       (select max(e.time) from activity.event e
        where e.person = p.id and e.status = 'ok') as last_seen
from platform.person p
"""
_MEMBERS = """
coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name, p.id)
          from platform.{link} l join platform.person p on p.id = l.person_id
          where l.{column} = g.id), '[]')
"""
_POSITIONS = f"""
select g.id::text, g.name, g.description,
       {_MEMBERS.format(link="person_position", column="position_id")} as people,
       coalesce((select jsonb_object_agg(r.entity, jsonb_build_object(
                    'read', r.read, 'write', r.write, 'create', r."create",
                    'delete', r."delete", 'hidden', r.hidden_fields,
                    'open', r.source = 'proposal'))
                 from platform.position_rule r where r.position_id = g.id), '{{}}') as rules
from platform.position g
"""
_TEAMS = f"""
select g.id::text, g.name, {_MEMBERS.format(link="team_member", column="team_id")} as members
from platform.team g
"""
_GRANTS = """
select 'position' as "from", o.name, r.entity, r.read, r.write, r."create", r."delete",
       r.hidden_fields as hidden
from platform.position_rule r
join platform.position o on o.id = r.position_id
join platform.person_position h on h.position_id = o.id
where h.person_id = %(person)s
union all
select 'personal', null, r.entity, r.read, r.write, r."create", r."delete", r.hidden_fields
from platform.person_rule r where r.person_id = %(person)s
order by 1 desc, 2
"""
# The modules a person rules as manager of the app that brought them (only admins read these).
_MANAGED = """
select a.module, a.app from platform.module_app a join platform.app_manager m using (app)
where m.person_id = %s
"""
_OPEN = """
select o.id::text as position_id, o.name as position, r.entity, r.read, r.write, r."create",
       r."delete", r.hidden_fields as hidden
from platform.position_rule r join platform.position o on o.id = r.position_id
where r.source = 'proposal'
"""
OPEN_HINT = (
    "Diese Rechte haben die Module selbst vorgeschlagen, und sie gelten schon. Mit "
    "„Bestätigen“ sagst du: So soll es bleiben. Passt etwas nicht, ändere das Recht; auch "
    "dann ist es entschieden und steht nicht mehr hier."
)
_LOG = """
select l.id::text, l.created_at as time, l.title, l.details, p.id::text as by_id, p.name as by_name
from platform.change_log l left join platform.person p on p.id = l.person_id
where l.details->>'kind' = 'rights' and (%(before)s::uuid is null or l.id < %(before)s::uuid)
order by l.id desc limit %(limit)s
"""
_MAIL = """
select id::text, created_at, module, recipient as "to", subject, text, html, status, error,
       about_entity, about_id::text
from platform.mail where %(before)s::uuid is null or id < %(before)s::uuid
order by id desc limit %(limit)s
"""
# What a person holds by name: (table of the names, link table, word, unknown name).
_HELD = {
    "positions": ("position", "person_position", "Rollen", "Die Rolle „{}“ gibt es nicht."),
    "teams": ("team", "team_member", "Teams", "Das Team „{}“ gibt es nicht."),
}
# What is switched on or off for a person: (title when on, title when off, on, off, refusal
# when someone switches it off for themselves).
_SWITCHES = {
    "admin": (
        "{} ist jetzt Admin",
        "{} ist kein Admin mehr",
        "Admin",
        "kein Admin",
        "Du kannst dir die Admin-Rechte nicht selbst nehmen. Das kann ein anderer Admin tun.",
    ),
    "active": (
        "{}: Zugang wieder eingeschaltet",
        "{}: Zugang abgeschaltet",
        "eingeschaltet",
        "abgeschaltet",
        "Du kannst deinen eigenen Zugang nicht abschalten. Das kann ein anderer Admin tun.",
    ),
}
# Who holds rules: (rule table, its column, title of a change, title when a proposal is confirmed).
_RULES = {
    "position": (
        "position_rule",
        "position_id",
        "Rolle „{name}“: Rechte für {many} geändert",
        "Rolle „{name}“: Vorschlag für {many} bestätigt",
    ),
    "person": ("person_rule", "person_id", "{name}: eigene Rechte für {many} geändert", ""),
}
# Groups with a unique name: (word, name missing, name taken).
_NAMED = {
    "position": ("Rolle", "Wie heißt die Rolle?", "Eine Rolle mit diesem Namen gibt es schon."),
    "team": ("Team", "Wie heißt das Team?", "Ein Team mit diesem Namen gibt es schon."),
}


def _id(value: str, missing: str | None = None) -> str:
    try:
        return str(UUID(value))
    except ValueError:
        raise NotFound(missing) from None


def _listed(names: Sequence[str], nothing: str = "keine") -> str:
    return ", ".join(names) or nothing


def _page(session: Session, limit: int | None, before: str | None) -> dict[str, Any]:
    tunables = session.setup.tunables
    return {
        "limit": min(tunables.default_limit if limit is None else limit, tunables.max_limit),
        "before": before and _id(before),
    }


# One row per change of a right: who, whom or which position, what, before, after, and whether
# the admin took it from a proposal. Written in the transaction that makes the change.
def _log(
    session: Session,
    what: str,
    subject: Subject,
    title: str,
    before: str | None,
    after: str | None,
    *,
    entity: str | None = None,
    proposal: bool = False,
) -> None:
    kind, subject_id, name = subject
    details = {
        "kind": "rights",
        "what": what,
        "subject": {"kind": kind, "id": subject_id, "name": name},
        "entity": entity,
        "before": before,
        "after": after,
        "proposal": proposal,
    }
    session.execute(
        "insert into platform.change_log (person_id, title, details) values (%s, %s, %s)",
        (session.person and session.person["id"], title, Jsonb(details)),
    )


def rights_log(session: Session, limit: int | None, before: str | None) -> list[dict[str, Any]]:
    rows = session.execute(_LOG, _page(session, limit, before)).fetchall()
    return [
        {
            "id": row["id"],
            "time": row["time"],
            "by": row["by_id"] and {"id": row["by_id"], "name": row["by_name"]},
            "title": row["title"],
            **{key: value for key, value in row["details"].items() if key != "kind"},
        }
        for row in rows
    ]


def sent_mail(session: Session, limit: int | None, before: str | None) -> list[dict[str, Any]]:
    return session.execute(_MAIL, _page(session, limit, before)).fetchall()


def people(session: Session) -> list[dict[str, Any]]:
    return session.execute(f"{_PEOPLE} order by p.name, p.id").fetchall()


def person(session: Session, person_id: str) -> dict[str, Any]:
    missing = "Diese Person gibt es nicht."
    found = session.execute(f"{_PEOPLE} where p.id = %s", (_id(person_id, missing),)).fetchone()
    if found is None:
        raise NotFound(missing)
    return found


def change_person(
    session: Session, person_id: str, changes: Mapping[str, Any], *, proposal: bool = False
) -> dict[str, Any]:
    before = person(session, person_id)
    name = before["name"]
    subject = ("person", before["id"], name)
    decided = reach(session)
    for kind, (table, link, word, unknown) in _HELD.items():
        wanted = changes.get(kind)
        if wanted is None or set(wanted) == set(before[kind]):
            continue
        if decided.modules is not None and kind != "positions":
            raise Forbidden(ADMINS_ONLY)
        named = session.execute(
            f"select id::text, name from platform.{table} where name = any(%s)",
            (sorted({*wanted, *before[kind]}),),
        ).fetchall()
        missing = [each for each in wanted if each not in {row["name"] for row in named}]
        if missing:
            raise Invalid(unknown.format(missing[0]), field=kind)
        moved = [row for row in named if (row["name"] in wanted) != (row["name"] in before[kind])]
        _within(session, moved)
        given = [row["id"] for row in moved if row["name"] in wanted]
        taken = [row["id"] for row in moved if row["name"] not in wanted]
        session.execute(
            f"delete from platform.{link} where person_id = %s and {table}_id = any(%s::uuid[])",
            (before["id"], taken),
        )
        session.execute(
            f"insert into platform.{link} (person_id, {table}_id) select %s, unnest(%s::uuid[])",
            (before["id"], given),
        )
        title = f"{name}: {word} geändert"
        after = _listed(sorted(set(wanted)))
        _log(
            session,
            f"person.{kind}",
            subject,
            title,
            _listed(before[kind]),
            after,
            proposal=proposal,
        )
    for flag, (switched_on, switched_off, on, off, not_yourself) in _SWITCHES.items():
        wanted = changes.get(flag)
        if wanted is None or wanted == before[flag]:
            continue
        if decided.modules is not None:
            raise Forbidden(ADMINS_ONLY)
        if not wanted and session.person and session.person["id"] == before["id"]:
            raise Invalid(not_yourself, field=flag)
        session.execute(
            f"update platform.person set {flag} = %s where id = %s", (wanted, before["id"])
        )
        title = (switched_on if wanted else switched_off).format(name)
        _log(
            session, f"person.{flag}", subject, title, off if wanted else on, on if wanted else off
        )
    return person(session, before["id"])


def _shown(
    schema: Schema, rules: Mapping[str, Mapping[str, Any]], seen: Reach = Reach(None)
) -> dict[str, dict[str, Any]]:
    return {
        key: {**rules[key], "text": _text(schema, key, rules[key])}
        for key in allowed_rules(schema)
        if key in rules and seen.covers(key)
    }


def _text(schema: Schema, key: str, rule: Mapping[str, Any]) -> str:
    apart = {op: [rule[op]] if rule.get(op) else None for op in ("create", "delete")}
    return rule_text(
        schema,
        key,
        [rule["read"]],
        [rule["write"]],
        rule["hidden"],
        apart["create"],
        apart["delete"],
    )


def positions(session: Session, schema: Schema) -> list[dict[str, Any]]:
    rows = session.execute(f"{_POSITIONS} order by g.name").fetchall()
    seen = reach(session)
    return [row | {"rules": _shown(schema, row["rules"], seen)} for row in rows]


def position(session: Session, schema: Schema, position_id: str) -> dict[str, Any]:
    missing = "Diese Rolle gibt es nicht."
    row = session.execute(f"{_POSITIONS} where g.id = %s", (_id(position_id, missing),)).fetchone()
    if row is None:
        raise NotFound(missing)
    return row | {"rules": _shown(schema, row["rules"], reach(session))}


# A name for a position or a team: filled in, and not taken by another one, whatever the case.
def _free_name(session: Session, kind: str, name: str, own_id: str | None = None) -> str:
    _, missing, taken = _NAMED[kind]
    name = name.strip()
    if not name:
        raise Invalid(missing, field="name")
    if session.execute(
        f"select 1 from platform.{kind} "
        "where lower(name) = lower(%s) and id::text is distinct from %s",
        (name, own_id),
    ).fetchone():
        raise Invalid(taken, field="name")
    return name


def _rename(session: Session, kind: str, found: Mapping[str, Any], name: str | None) -> str:
    if name is None or name.strip() == found["name"]:
        return found["name"]
    word = _NAMED[kind][0]
    name = _free_name(session, kind, name, found["id"])
    session.execute(f"update platform.{kind} set name = %s where id = %s", (name, found["id"]))
    title = f"{word} „{found['name']}“ heißt jetzt „{name}“"
    _log(session, f"{kind}.renamed", (kind, found["id"], name), title, found["name"], name)
    return name


# A new position gets a rule for every entity its maker decides on, `none` where nothing is given:
# a missing rule would be filled with the module's proposal at the next publish.
def create_position(
    session: Session,
    schema: Schema,
    name: str,
    description: str,
    rules: Mapping[str, Rule],
    *,
    proposal: bool = False,
) -> dict[str, Any]:
    name = _free_name(session, "position", name)
    for key, rule in rules.items():
        check_rule(schema, key, rule)
        _settable(session, schema, key)
    decided = reach(session)
    created = session.execute(
        "insert into platform.position (name, description) values (%s, %s) returning id::text",
        (name, description.strip()),
    ).fetchone()["id"]
    for key in filter(decided.covers, allowed_rules(schema)):
        rule = rules.get(key, NONE)
        session.execute(
            "insert into platform.position_rule "
            '(position_id, entity, read, write, "create", "delete", hidden_fields, source) '
            "values (%s, %s, %s, %s, %s, %s, %s, 'admin')",
            (created, key, rule.read, rule.write, rule.create, rule.delete, list(rule.hidden)),
        )
    found = position(session, schema, created)
    granted = [
        f"{schema.entities[key].spec.label.many}: {rule['text']}"
        for key, rule in found["rules"].items()
        if rule["read"] != "none"
    ]
    after = _listed(granted, "noch keine Rechte")
    title = f"Neue Rolle „{name}“"
    _log(
        session,
        "position.created",
        ("position", created, name),
        title,
        None,
        after,
        proposal=proposal,
    )
    return found


def change_position(
    session: Session, schema: Schema, position_id: str, name: str | None, description: str | None
) -> dict[str, Any]:
    found = position(session, schema, position_id)
    _within(session, [found])
    name = _rename(session, "position", found, name)
    if description is not None and description.strip() != found["description"]:
        session.execute(
            "update platform.position set description = %s where id = %s",
            (description.strip(), found["id"]),
        )
        title = f"Rolle „{name}“: Beschreibung geändert"
        subject = ("position", found["id"], name)
        _log(
            session, "position.described", subject, title, found["description"], description.strip()
        )
    return position(session, schema, found["id"])


def delete_position(session: Session, schema: Schema, position_id: str) -> None:
    found = position(session, schema, position_id)
    _within(session, [found])
    if found["people"]:
        holders = _listed([each["name"] for each in found["people"]])
        raise InUse(
            f"Die Rolle „{found['name']}“ haben noch: {holders}. Gib ihnen zuerst eine andere "
            "Rolle, dann lässt sie sich löschen."
        )
    session.execute("delete from platform.position where id = %s", (found["id"],))
    title = f"Rolle „{found['name']}“ gelöscht"
    _log(
        session,
        "position.deleted",
        ("position", found["id"], found["name"]),
        title,
        found["name"],
        None,
    )


# Sets, or with `wanted=None` removes, the rule a position or a person holds for one entity.
# `confirms`: the rule was a proposal no admin had looked at; keeping it as it is decides it too.
def _write_rule(
    session: Session,
    schema: Schema,
    subject: Subject,
    key: str,
    wanted: Rule | None,
    *,
    proposal: bool = False,
    confirms: bool = False,
) -> None:
    kind, subject_id, name = subject
    table, column, changed, confirmed = _RULES[kind]
    info = check_rule(schema, key, wanted) if wanted else ruled_entity(schema, key)
    _settable(session, schema, key)
    held = (subject_id, key)
    was = session.execute(
        f'select read, write, "create", "delete", hidden_fields as hidden from platform.{table} '
        f"where {column} = %s and entity = %s",
        held,
    ).fetchone()
    before = was and _text(schema, key, was)
    after = wanted and _text(schema, key, wanted.model_dump())
    if before == after and not confirms:
        return
    if wanted:
        session.execute(
            f'insert into platform.{table} ({column}, entity, read, write, "create", "delete", '
            f"hidden_fields) values (%s, %s, %s, %s, %s, %s, %s) on conflict ({column}, entity) "
            "do update set read = excluded.read, write = excluded.write, "
            '"create" = excluded."create", "delete" = excluded."delete", '
            "hidden_fields = excluded.hidden_fields",
            (*held, wanted.read, wanted.write, wanted.create, wanted.delete, list(wanted.hidden)),
        )
    else:
        session.execute(f"delete from platform.{table} where {column} = %s and entity = %s", held)
    title = (confirmed if before == after else changed).format(name=name, many=info.spec.label.many)
    _log(
        session,
        f"{kind}.rule",
        subject,
        title,
        before,
        after,
        entity=key,
        proposal=proposal or before == after,
    )


def set_position_rule(
    session: Session,
    schema: Schema,
    position_id: str,
    key: str,
    rule: Rule,
    *,
    proposal: bool = False,
) -> dict[str, Any]:
    found = position(session, schema, position_id)
    subject = ("position", found["id"], found["name"])
    was_open = found["rules"].get(key, {}).get("open", False)
    _write_rule(session, schema, subject, key, rule, proposal=proposal, confirms=was_open)
    session.execute(
        "update platform.position_rule set source = 'admin' where position_id = %s and entity = %s",
        (found["id"], key),
    )
    return position(session, schema, found["id"])["rules"][key]


# Rules a module proposed and no admin has confirmed or changed yet, by position and module, so
# that an admin decides a whole module for a position at once.
def open_rules(session: Session, schema: Schema) -> dict[str, Any]:
    seen = reach(session)
    order = {key: n for n, key in enumerate(filter(seen.covers, allowed_rules(schema)))}
    rows = sorted(
        (row for row in session.execute(_OPEN) if row["entity"] in order),
        key=lambda row: (row["position"], order[row["entity"]]),
    )
    return {
        "hint": OPEN_HINT,
        "positions": [
            {
                "id": position_id,
                "name": name,
                "modules": [
                    {
                        "module": module,
                        "title": schema.manifests[module].title,
                        "rules": [
                            {
                                "entity": row["entity"],
                                "label": schema.entities[row["entity"]].spec.label.model_dump(),
                                **{key: row[key] for key in _KEYS},
                                "text": _text(schema, row["entity"], row),
                            }
                            for row in of_module
                        ],
                    }
                    for module, of_module in groupby(
                        of_position, key=lambda row: schema.entities[row["entity"]].module
                    )
                ],
            }
            for (position_id, name), of_position in groupby(
                rows, key=lambda row: (row["position_id"], row["position"])
            )
        ],
    }


def confirm_rules(
    session: Session, schema: Schema, rules: Sequence[tuple[str, str]]
) -> dict[str, Any]:
    for position_id, key in rules:
        held = position(session, schema, position_id)["rules"].get(key)
        if held is None:
            raise NotFound("Diesen Vorschlag gibt es nicht (mehr).")
        if held["open"]:
            set_position_rule(session, schema, position_id, key, Rule.model_validate(held))
    return open_rules(session, schema)


def _selections(session: Session, person_id: str) -> dict[str, list[dict[str, str]]]:
    chosen: dict[str, list[str]] = {}
    for row in session.execute(
        "select entity, record_id::text as id from platform.person_selection where person_id = %s",
        (person_id,),
    ):
        chosen.setdefault(row["entity"], []).append(row["id"])
    return {
        key: sorted(
            ({"id": found, "title": title} for found, title in titles(session, key, ids).items()),
            key=lambda record: record["title"],
        )
        for key, ids in chosen.items()
    }


# What a person may see and change on every entity, and where each grant comes from: being an
# admin, managing the app that brought the module, a position, a personal rule, records chosen for
# them. Grants add up; a field stays hidden only while every rule that lets the person read hides
# it (chosen records open rows, not fields; admins see every field).
def person_rights(session: Session, schema: Schema, person_id: str) -> dict[str, Any]:
    who = person(session, person_id)
    granted = session.execute(_GRANTS, {"person": who["id"]}).fetchall()
    managed = {row["module"]: row["app"] for row in session.execute(_MANAGED, (who["id"],))}
    chosen = _selections(session, who["id"])
    seen = reach(session)
    entities = []
    for key, rules in allowed_rules(schema).items():
        if not seen.covers(key):
            continue
        info = schema.entities[key]
        given = [
            *([_ALL | {"from": "admin"}] if who["admin"] else []),
            *(
                [_ALL | {"from": "manager", "name": managed[info.module]}]
                if info.module in managed
                else []
            ),
            *(grant for grant in granted if grant["entity"] == key),
            *([_CHOSEN] if key in chosen else []),
        ]
        held = [
            {name: grant[name] for name in _ALL} | {"text": _text(schema, key, grant)}
            for grant in given
        ]
        reading = [
            set(grant["hidden"])
            for grant in held
            if grant["from"] in ("position", "personal") and grant["read"] != "none"
        ]
        reads, writes, creates, deletes = (
            [rule for rule in rules[1:] if rule in {grant[op] or grant["write"] for grant in held}]
            for op in ("read", "write", "create", "delete")
        )
        hidden = [
            name
            for name in info.spec.fields
            if reading and not who["admin"] and name in set.intersection(*reading)
        ]
        entities.append(
            {
                "entity": key,
                "module": info.module,
                "label": info.spec.label.model_dump(),
                "read": reads,
                "write": writes,
                "create": creates,
                "delete": deletes,
                "hidden": hidden,
                "text": rule_text(schema, key, reads, writes, hidden, creates, deletes),
                "sources": held,
            }
        )
    personal = {
        grant["entity"]: {name: grant[name] for name in _KEYS}
        for grant in granted
        if grant["from"] == "personal"
    }
    return {
        "person": who,
        "entities": entities,
        "personal": _shown(schema, personal, seen),
        "selections": chosen,
    }


# Everyone's access at once: the organization's mapping as the admin page shows it.
def organization_access(session: Session, schema: Schema) -> dict[str, Any]:
    return {"people": [person_rights(session, schema, row["id"]) for row in people(session)]}


# What one person would see after a change, before it is saved: the change is made inside this
# transaction and taken back, and the records are counted through the person's eyes, so the
# database's row security answers as it would afterwards.
def preview(
    session: Session, schema: Schema, person_id: str, change: Callable[[], None]
) -> dict[str, Any]:
    before = _seen_by(session, schema, person_id)
    with session.trial():
        change()
        after = _seen_by(session, schema, person_id)
    return {"before": before, "after": after}


def _seen_by(session: Session, schema: Schema, person_id: str) -> dict[str, Any]:
    rights = person_rights(session, schema, person_id)
    with session.seeing_as(rights["person"]["id"]) as seen:
        counted = {
            entity["entity"]: Records(seen, schema.entities[entity["entity"]]).count()
            for entity in rights["entities"]
        }
    return rights | {
        "entities": [
            entity | {"records": counted[entity["entity"]]} for entity in rights["entities"]
        ]
    }


def set_person_rule(
    session: Session, schema: Schema, person_id: str, key: str, rule: Rule | None
) -> dict[str, Any]:
    who = person(session, person_id)
    _write_rule(session, schema, ("person", who["id"], who["name"]), key, rule)
    return person_rights(session, schema, who["id"])


# The records behind the `selected` rule of one person, replaced as a whole.
def select_records(
    session: Session, schema: Schema, person_id: str, key: str, ids: Sequence[str]
) -> list[dict[str, str]]:
    who = person(session, person_id)
    info = ruled_entity(schema, key)
    _settable(session, schema, key)
    gone = "Einen der ausgewählten Einträge gibt es nicht (mehr)."
    wanted = sorted({_id(each, gone) for each in ids})
    if len(titles(session, key, wanted)) < len(wanted):
        raise Invalid(gone, field="ids")
    before = _selections(session, who["id"]).get(key, [])
    session.execute(
        "delete from platform.person_selection where person_id = %s and entity = %s",
        (who["id"], key),
    )
    session.execute(
        "insert into platform.person_selection (person_id, entity, record_id) "
        "select %s, %s, unnest(%s::uuid[])",
        (who["id"], key, wanted),
    )
    after = _selections(session, who["id"]).get(key, [])
    if before != after:
        title = f"{who['name']}: ausgewählte {info.spec.label.many} geändert"
        subject = ("person", who["id"], who["name"])
        chosen = [_listed([record["title"] for record in records]) for records in (before, after)]
        _log(session, "person.selection", subject, title, *chosen, entity=key)
    return after


def teams(session: Session) -> list[dict[str, Any]]:
    return session.execute(f"{_TEAMS} order by g.name").fetchall()


def team(session: Session, team_id: str) -> dict[str, Any]:
    missing = "Dieses Team gibt es nicht."
    found = session.execute(f"{_TEAMS} where g.id = %s", (_id(team_id, missing),)).fetchone()
    if found is None:
        raise NotFound(missing)
    return found


def _set_members(session: Session, found: Mapping[str, Any], members: Sequence[str]) -> None:
    missing = "Eine der Personen gibt es nicht."
    wanted = sorted({_id(each, missing) for each in members})
    known = session.execute(
        "select count(*) as known from platform.person where id = any(%s::uuid[])", (wanted,)
    ).fetchone()["known"]
    if known < len(wanted):
        raise Invalid(missing, field="members")
    before = sorted(each["id"] for each in found["members"])
    if before == wanted:
        return
    session.execute("delete from platform.team_member where team_id = %s", (found["id"],))
    session.execute(
        "insert into platform.team_member (team_id, person_id) select %s, unnest(%s::uuid[])",
        (found["id"], wanted),
    )
    names = [
        _listed([each["name"] for each in members], "niemand")
        for members in (found["members"], team(session, found["id"])["members"])
    ]
    title = f"Team „{found['name']}“: Mitglieder geändert"
    _log(session, "team.members", ("team", found["id"], found["name"]), title, *names)


def create_team(session: Session, name: str, members: Sequence[str]) -> dict[str, Any]:
    name = _free_name(session, "team", name)
    created = session.execute(
        "insert into platform.team (name) values (%s) returning id::text", (name,)
    ).fetchone()["id"]
    _log(session, "team.created", ("team", created, name), f"Neues Team „{name}“", None, name)
    _set_members(session, team(session, created), members)
    return team(session, created)


def change_team(
    session: Session, team_id: str, name: str | None, members: Sequence[str] | None
) -> dict[str, Any]:
    found = team(session, team_id)
    found = found | {"name": _rename(session, "team", found, name)}
    if members is not None:
        _set_members(session, found, members)
    return team(session, found["id"])


def delete_team(session: Session, team_id: str) -> None:
    found = team(session, team_id)
    session.execute("delete from platform.team where id = %s", (found["id"],))
    title = f"Team „{found['name']}“ gelöscht"
    members = _listed([each["name"] for each in found["members"]], "niemand")
    _log(session, "team.deleted", ("team", found["id"], found["name"]), title, members, None)


# Who may use a connector the organization linked for everyone, besides its admins, who always may
# (docs/OUTSIDE.md, "Who sees what"): the people the admins listed.
def connector_people(session: Session, connector: str) -> dict[str, Any]:
    rows = session.execute(
        "select p.id::text, p.name from platform.connector_person c "
        "join platform.person p on p.id = c.person_id where c.connector = %s order by p.name, p.id",
        (connector,),
    ).fetchall()
    return {"connector": connector, "people": rows}


def set_connector_people(session: Session, connector: str, people: Sequence[str]) -> dict[str, Any]:
    missing = "Eine der Personen gibt es nicht."
    wanted = sorted({_id(each, missing) for each in people})
    known = session.execute(
        "select count(*) as known from platform.person where id = any(%s::uuid[])", (wanted,)
    ).fetchone()["known"]
    if known < len(wanted):
        raise Invalid(missing, field="people")
    before = connector_people(session, connector)["people"]
    if sorted(each["id"] for each in before) == wanted:
        return connector_people(session, connector)
    session.execute("delete from platform.connector_person where connector = %s", (connector,))
    session.execute(
        "insert into platform.connector_person (connector, person_id) "
        "select %s, unnest(%s::uuid[])",
        (connector, wanted),
    )
    after = connector_people(session, connector)
    names = [
        _listed([each["name"] for each in rows], "nur Admins") for rows in (before, after["people"])
    ]
    title = f"Verbindung „{connector}“: wer sie nutzen darf geändert"
    _log(session, "connector.people", ("connector", connector, connector), title, *names)
    return after


_OPENERS = """
select c.module, coalesce(array_agg(o.position_id::text order by p.name)
                          filter (where o.position_id is not null), '{}') as positions
from platform.module_closed c
left join platform.module_opener o using (module)
left join platform.position p on p.id = o.position_id
group by c.module
"""


# The modules with pages of their own, in the order of the work, and who opens each: `positions`
# null for everyone, else the ids of the positions it is open to besides admins and whoever
# manages its app (none: only them).
def module_access(session: Session, schema: Schema) -> list[dict[str, Any]]:
    closed = {row["module"]: row["positions"] for row in session.execute(_OPENERS)}
    manifests = schema.manifests
    return [
        {
            "module": name,
            "title": manifests[name].title,
            "icon": manifests[name].icon,
            "group": manifests[name].navigation.group if manifests[name].navigation else None,
            "positions": closed.get(name),
        }
        for name in work_order(manifests)
        if manifests[name].navigation or manifests[name].screens or manifests[name].entities
    ]


def _openers_said(session: Session, ids: Sequence[str] | None) -> str:
    if ids is None:
        return "alle"
    names = session.execute(
        "select name from platform.position where id = any(%s::uuid[]) order by name", (ids,)
    ).fetchall()
    return _listed([row["name"] for row in names], "nur Admins")


# Opens a module to everyone (`positions` None) or closes it to all but these positions.
def set_module_access(
    session: Session, schema: Schema, module: str, positions: Sequence[str] | None
) -> dict[str, Any]:
    found = _module_opened(session, schema, module)
    missing = "Eine der Rollen gibt es nicht."
    wanted = None if positions is None else sorted({_id(each, missing) for each in positions})
    if wanted is not None:
        known = session.execute(
            "select count(*) as known from platform.position where id = any(%s::uuid[])", (wanted,)
        ).fetchone()["known"]
        if known < len(wanted):
            raise Invalid(missing, field="positions")
    before = found["positions"]
    if (None if before is None else sorted(before)) == wanted:
        return found
    session.execute("delete from platform.module_closed where module = %s", (module,))
    if wanted is not None:
        session.execute("insert into platform.module_closed (module) values (%s)", (module,))
        session.execute(
            "insert into platform.module_opener (module, position_id) "
            "select %s, unnest(%s::uuid[])",
            (module, wanted),
        )
    title = f"Modul „{found['title']}“: wer es öffnet geändert"
    said = [_openers_said(session, ids) for ids in (before, wanted)]
    _log(session, "module.opened", ("module", module, found["title"]), title, *said)
    return _module_opened(session, schema, module)


def _module_opened(session: Session, schema: Schema, module: str) -> dict[str, Any]:
    for each in module_access(session, schema):
        if each["module"] == module:
            return each
    raise NotFound("Dieses Modul gibt es nicht.")
