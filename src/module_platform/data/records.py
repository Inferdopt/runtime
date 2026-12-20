from __future__ import annotations

import builtins
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import replace
from datetime import datetime
from decimal import Decimal
from functools import cache
from time import perf_counter
from typing import Any
from uuid import UUID

from psycopg import errors, sql

from module_platform.data import query
from module_platform.data.errors import (
    Forbidden,
    InUse,
    Invalid,
    ModuleMistake,
    NotAvailable,
    NotFound,
    Viewing,
)
from module_platform.data.numbering import next_number
from module_platform.data.query import ID_TYPES, Other, Values
from module_platform.data.schema import PLATFORM_TARGETS, SYSTEM_FIELDS, EntityInfo, Schema
from module_platform.data.session import Session, Step
from module_platform.data.values import PERIODS, display, label, parse, periods, required
from module_platform.database.rules import detail
from module_platform.events import outbox
from module_platform.manifest import expressions
from module_platform.manifest.entities import entity_key
from module_platform.manifest.models import NUMERIC_TYPES, FieldSpec, Rule, Scalar

TITLE_DEPTH = 2
OWN_ONLY = "Du kannst das nur für dich selbst eintragen."
# the largest number PostgreSQL takes as a limit or an offset (bigint)
_LARGEST = 2**63 - 1
# a module's `on_save` code that writes records whose `on_save` writes again: how deep it may go
SAVING_DEPTH = 4
# how many `on_save` calls are running right now in this step (ctx.ai is not for them)
saving: ContextVar[int] = ContextVar("saving", default=0)
# the column a row's person or file field brings its name in (Records._extra)
_NAME = "_name_"
_NAMED = frozenset(PLATFORM_TARGETS.values())
_POLICIES = (
    "select cmd, permissive, qual from pg_policies "
    "where schemaname = %s and tablename = %s and cmd in ('UPDATE', 'DELETE', 'ALL')"
)


class Record(dict):
    entity: str = ""
    # fields of another module's entity that the reading module does not use, with how to get them
    withheld: Mapping[str, str] = {}

    def __missing__(self, key: str) -> Any:
        if key in self.withheld:
            raise ModuleMistake(self.withheld[key])
        raise KeyError(key)


class Records:
    def __init__(
        self, session: Session, info: EntityInfo, *, reader: str | None = None, moving: bool = False
    ) -> None:
        self._session, self._info, self._reader = session, info, reader
        # an admin's data move (`X-Move`): read-only fields are written as given, and logged so
        self._moving = moving
        self._schema = session.setup.schema
        self._access = session.access(info)
        self._foreign = reader is not None and reader != info.module
        # a person's own request, as opposed to module code acting for them and to the system
        self._direct = reader is None and not session.system
        self._guarded = _guarded(self._schema, info)
        allowed = self._readable_fields() if self._foreign else info.fields.keys()
        # what the reading module's code does not get of another module's entity, and why
        self._withheld = {
            name: f"Module `{reader}` reads `{info.key}.{name}` without using it; "
            + self._schema.contracts.advice(reader, f"field:{info.key}.{name}")
            + "."
            for name in info.fields
            if name not in allowed
        }
        self._fields = {
            name: spec
            for name, spec in info.fields.items()
            if name in allowed and name not in self._access.hidden
        }
        shown = ("id", *SYSTEM_FIELDS, *self._fields)
        self._columns = {name: info.columns[name] for name in shown}

    # The fields this reader gets of the entity, by name.
    @property
    def fields(self) -> Mapping[str, FieldSpec]:
        return self._fields

    # `lock=True`: the record stays locked for others until this step's transaction ends, so
    # several reads and writes that depend on it see it as it is (only for someone who may
    # change it).
    def get(self, record_id: str, expand: Sequence[str] = (), *, lock: bool = False) -> Record:
        started = perf_counter()
        if lock:
            self._writable()
        values = Values()
        locking = sql.SQL(" FOR NO KEY UPDATE") if lock else query.NOTHING
        rows = self._rows(_is(record_id, values), values, locking=locking)
        if not rows:
            raise NotFound
        record = self._shape(rows, expand)[0]
        self._step("record.viewed", started, record["id"])
        return record

    def find(self, where: Mapping[str, Any]) -> Record | None:
        return next(iter(self.list(where, limit=1)), None)

    def list(
        self,
        where: Mapping[str, Any] | None = None,
        q: str | None = None,
        sort: str = "-created_at",
        limit: int | None = None,
        offset: int = 0,
        expand: Sequence[str] = (),
        fixed: Mapping[str, Any] | None = None,
    ) -> builtins.list[Record]:
        started = perf_counter()
        records = self._page(where, q, sort, limit, offset, expand, fixed)
        # the log tells a search from a filter the person set and from a plain look at the list
        kind = "search" if q else "list.filtered" if where else "list.viewed"
        seen = {"where": where or None, "q": q, "sort": sort, "results": len(records)}
        self._step(kind, started, attrs=seen)
        return records

    def _page(
        self,
        where: Mapping[str, Any] | None = None,
        q: str | None = None,
        sort: str = "-created_at",
        limit: int | None = None,
        offset: int = 0,
        expand: Sequence[str] = (),
        fixed: Mapping[str, Any] | None = None,
    ) -> builtins.list[Record]:
        self._asked([k.lstrip("-") for k in sort.split(",")] if isinstance(sort, str) else [None])
        if not all(isinstance(n, int) and 0 <= n <= _LARGEST for n in (offset, limit or 0)):
            raise Invalid("Seitengröße und Start müssen ganze Zahlen ab 0 sein.")
        values = Values()
        rows = self._rows(
            self._condition(where, q, values, fixed),
            values,
            ordered=query.order(self._columns, sort),
            limit=values.add(self._limit(limit)),
            offset=values.add(offset),
        )
        return self._shape(rows, expand)

    # Every record the person sees that the filters keep, for a list as a file: at most `most`,
    # and more is refused with a sentence, so that a file never holds a part of the list unseen.
    def every(
        self,
        where: Mapping[str, Any] | None = None,
        q: str | None = None,
        sort: str = "-created_at",
        fixed: Mapping[str, Any] | None = None,
        *,
        most: int,
    ) -> builtins.list[Record]:
        self._asked([key.lstrip("-") for key in sort.split(",")])
        values = Values()
        rows = self._rows(
            self._condition(where, q, values, fixed),
            values,
            ordered=query.order(self._columns, sort),
            limit=values.add(most + 1),
            offset=values.add(0),
        )
        if len(rows) > most:
            raise Invalid(
                f"Das sind mehr als {most} Einträge. Grenze die Liste mit einem Filter ein."
            )
        return self._shape(rows)

    def _limit(self, limit: int | None) -> int:
        tunables = self._session.setup.tunables
        return min(tunables.default_limit if limit is None else limit, tunables.max_limit)

    # A page and the total behind it. The two are separate statements, each with its own view of
    # what is committed, so a page that is not full counts its total itself: then a record a
    # job commits between them cannot make the total say more than the page holds.
    def page(
        self,
        where: Mapping[str, Any] | None = None,
        q: str | None = None,
        sort: str = "-created_at",
        limit: int | None = None,
        offset: int = 0,
        expand: Sequence[str] = (),
        fixed: Mapping[str, Any] | None = None,
    ) -> tuple[builtins.list[Record], int]:
        items = self.list(where, q, sort, limit, offset, expand, fixed)
        shown = offset + len(items)
        if len(items) < self._limit(limit) and (items or not offset):
            return items, shown
        total = self.count(where, q, fixed)
        return items, max(total, shown) if items else total

    def count(
        self,
        where: Mapping[str, Any] | None = None,
        q: str | None = None,
        fixed: Mapping[str, Any] | None = None,
    ) -> int:
        values = Values()
        statement = query.count(self._info, self._condition(where, q, values, fixed))
        return self._session.execute(statement, values).fetchone()["total"]

    # `period` groups a date or datetime field by the day, week, month or year it falls in; the
    # group is then that period's first day. `ranges` groups a number by even ranges chosen from
    # its values (query.even_ranges), every range from the lowest to the highest value once: the
    # group is where the range starts, `upto` where the next one does. `sort` orders the groups
    # by a figure (`-count`: the most first) and `limit` keeps the first of them. Groups by a
    # reference, person or choice carry the `title` people read.
    def aggregate(
        self,
        metrics: Sequence[Mapping[str, Any]],
        group_by: str | None = None,
        where: Mapping[str, Any] | None = None,
        period: str | None = None,
        fixed: Mapping[str, Any] | None = None,
        *,
        sort: str | None = None,
        limit: int | None = None,
        ranges: bool = False,
    ) -> builtins.list[dict[str, Any]]:
        self._asked([group_by, *(m.get("field") for m in metrics if isinstance(m, Mapping))])
        if (sort or limit or ranges) and not group_by:
            raise Invalid("Sortieren, begrenzen und in Bereiche teilen lassen sich nur Gruppen.")
        whole = isinstance(limit, int) and not isinstance(limit, bool)
        if limit is not None and not (whole and limit >= 1):
            raise Invalid("Wie viele Gruppen es höchstens sind, ist eine ganze Zahl ab 1.")
        tunables = self._session.setup.tunables
        values = Values()
        condition = query.conditions(
            self._columns,
            [self._resolved(fixed), self._resolved(where)],
            values,
            self._session.words(),
        )
        grouping = query.Grouping(group_by, period, tunables.time_zone) if group_by else None
        if grouping and ranges:
            condition, grouping = self._in_ranges(grouping, condition, values, bool(sort or limit))
            if grouping is None:
                return []
        statement = query.aggregate(
            self._info,
            self._columns,
            metrics,
            grouping,
            condition,
            values.add(min(limit or tunables.max_groups, tunables.max_groups)),
            sort,
        )
        rows = [
            {key: _plain(value) for key, value in row.items()}
            for row in self._session.execute(statement, values)
        ]
        if grouping and grouping.ranges:
            return _ranged(rows, grouping.ranges, metrics)
        spec = self._columns.get(group_by or "")
        if spec and spec.type in ID_TYPES:
            named = titles(self._session, _target(spec), [row["group"] for row in rows])
            return [row | {"title": named.get(row["group"])} for row in rows]
        if spec and spec.options:
            return [
                row | {"title": display(spec, row["group"], self._session.setup.zone)}
                for row in rows
            ]
        return rows

    # One figure of the records `where` keeps as a statement of its own, for figures asked together
    # in one round trip (runtime/start.py); `values` holds what all of them send.
    def figure(
        self, metric: Mapping[str, Any], where: Mapping[str, Any], values: Values
    ) -> sql.Composed:
        self._asked([metric.get("field")])
        words = self._session.words()
        condition = query.conditions(self._columns, [self._resolved(where)], values, words)
        return query.aggregate(self._info, self._columns, [metric], None, condition, query.NOTHING)

    # A number's ranges, chosen from the lowest and the highest value the condition keeps (none
    # without a value); records without a value are left out.
    def _in_ranges(
        self, grouping: query.Grouping, condition: sql.Composable, values: Values, ordered: bool
    ) -> tuple[sql.Composable, query.Grouping | None]:
        spec = query.known(self._columns, grouping.field)
        if spec.type not in NUMERIC_TYPES or grouping.period or ordered:
            raise Invalid(
                f"In Bereiche teilen lässt sich nur eine Zahl, ohne Zeitraum und Sortierung, nicht "
                f"„{label(grouping.field, spec)}“ so."
            )
        kept = sql.SQL("{} AND {} IS NOT NULL").format(condition, sql.Identifier(grouping.field))
        found = self._session.execute(query.bounds(self._info, grouping.field, kept), values)
        row = found.fetchone()
        if row["low"] is None:
            return kept, None
        chosen = query.even_ranges(Decimal(row["low"]), Decimal(row["high"]), spec.type == "int")
        return kept, replace(grouping, ranges=chosen)

    def create(self, values: Mapping[str, Any]) -> Record:
        started = perf_counter()
        self._writable("create")
        session, info = self._session, self._info
        row = self._given(values)
        for name, spec in info.fields.items():
            if name not in row and spec.default is not None:
                row[name] = parse(name, spec, self._keyword(spec, spec.default))
        row |= self._saved(row, None)
        for name, spec in info.fields.items():
            if spec.required and not spec.auto and row.get(name) is None:
                raise required(name, spec)
        self._check_targets(row)
        if (
            self._direct
            and self._guarded
            and _under_lock(session, info, [row.get(info.spec.parent)])
        ):
            raise self._closed()
        # module code may carry a number over (the order of an offer keeps the offer's number)
        row |= {
            name: next_number(session, info, name)
            for name, spec in info.fields.items()
            if spec.auto and row.get(name) is None
        }
        if session.system and session.actor:
            row |= {"created_by": session.actor, "updated_by": session.actor}
        sent = Values()
        statement = query.insert(info, row, info.columns, sent)
        stored = self._write(statement + self._extra(), sent, "create")
        changes = {
            name: {"before": None, "after": stored[name]}
            for name in info.fields
            if stored[name] is not None
        }
        outbox.emit(
            session, info.module, info.name, "created", _fields(info, stored), changes, self._moving
        )
        self._bind_files(str(stored["id"]), row)
        moved = {"moved": True} if self._moving else None
        self._step("record.created", started, str(stored["id"]), changes, attrs=moved)
        return self._shape([stored])[0]

    # One record per week or month of a snapped date field, from the period `values[field]` is in
    # to the one `until` is in, the other values the same. All of them or none: a period refused
    # (a rule, a full week) is named with its reason, and the person changes the form and tries
    # again without finding half of it made.
    def create_series(
        self, values: Mapping[str, Any], field: str, until: Any
    ) -> builtins.list[Record]:
        spec = self._info.fields.get(field)
        if spec is None or not spec.snap:
            raise Invalid("Mehrere auf einmal gehen nur über Wochen oder Monate.", field=field)
        first, last = parse(field, spec, values.get(field)), parse(field, spec, until)
        if first is None:
            raise required(field, spec)
        if last is None or last < first:
            raise Invalid(f"„Bis“ liegt vor „{label(field, spec)}“.", field=field)
        starts = list(periods(spec.snap, first, last))
        most = self._session.setup.tunables.max_periods
        if len(starts) > most:
            raise Invalid(
                f"Höchstens {most} auf einmal. Wähl einen kürzeren Zeitraum.", field=field
            )
        made: builtins.list[Record] = []
        refused: builtins.list[str] = []
        with self._session.savepoint():
            for start in starts:
                try:
                    with self._session.savepoint():
                        made.append(self.create({**values, field: start}))
                except Invalid as error:
                    refused.append(f"{PERIODS[spec.snap].text(start)}: {error.message}")
            if refused:
                raise Invalid(" ".join([*refused, "Angelegt ist noch nichts."]))
        return made

    # The record as it would be stored with these values, without storing anything: its defaults
    # and what the module's `on_save` code fills in, for a form that shows it while one types.
    def preview(self, values: Mapping[str, Any], record_id: str | None = None) -> dict[str, Any]:
        self._writable("write" if record_id else "create")
        info = self._info
        row = self._given(values)
        stored = self._row(record_id) if record_id else None
        if stored is None:
            row = {
                name: parse(name, spec, self._keyword(spec, spec.default))
                for name, spec in info.fields.items()
                if spec.default is not None
            } | row
        refused = None
        try:
            with self._session.trial():
                row |= self._saved(row, stored)
        except Invalid as refusal:
            # while a form is typed, what `on_save` refuses is no failure yet: saving says it
            refused = refusal.message
        links = {name: info.fields[name] for name in row if info.fields[name].type in ID_TYPES}
        named = {
            target: titles(self._session, target, [row[name] for name in names])
            for target, names in _by_target(links).items()
        }
        refs = {
            name: {"id": str(row[name]), "title": named[_target(spec)].get(str(row[name]), "")}
            for name, spec in links.items()
            if row[name]
        }
        hidden = self._access.hidden
        shown = {name: _plain(value) for name, value in row.items() if name not in hidden}
        shown["_refs"] = {name: ref for name, ref in refs.items() if name not in hidden}
        return shown | ({"_refused": refused} if refused else {})

    def update(
        self, record_id: str, values: Mapping[str, Any], *, declared: bool = False
    ) -> Record:
        started = perf_counter()
        self._writable()
        session, info = self._session, self._info
        row = self._given(values, declared=declared)
        if not row:
            return self.get(record_id)
        if info.key in session.setup.saving:
            row |= self._saved(row, self.lock(record_id))
        missing = next(
            (n for n, value in row.items() if value is None and info.columns[n].required), None
        )
        if missing:
            raise required(missing, info.columns[missing])
        self._check_targets(row)
        if self._direct and self._guarded and not declared:
            stored = self.lock(record_id)
            moved = {name: value for name, value in row.items() if name == info.spec.parent}
            if locked(session, info, [stored, stored | moved]):
                raise self._closed()
        if session.system and session.actor:
            row["updated_by"] = session.actor
        sent = Values()
        statement = query.update(info, sent.add(_id(record_id)), row, info.columns, sent)
        stored = self._write(statement + self._extra(), sent, "write")
        if stored is None:
            raise self._gone(record_id)
        changes = {
            name: {"before": stored[query.OLD + name], "after": stored[name]}
            for name in row
            if name != "updated_by" and stored[query.OLD + name] != stored[name]
        }
        self._bind_files(record_id, {name: change["after"] for name, change in changes.items()})
        if changes:
            outbox.emit(
                session, info.module, info.name, "updated", _fields(info, stored), changes,
                self._moving,
            )  # fmt: skip
            moved = {"moved": True} if self._moving else None
            self._step("record.updated", started, str(stored["id"]), changes, attrs=moved)
        return self._shape([stored])[0]

    # A file put into a file field belongs to the record from then on, as if it had been uploaded
    # on it: one kept for the person alone (a photo taken before the record existed) is seen by
    # whoever sees the record. Only a file the person may see gets into a field (check_target).
    def _bind_files(self, record_id: str, row: Mapping[str, Any]) -> None:
        nodes = [
            f"document:{value}"
            for name, value in row.items()
            if value and name in self._info.columns and self._info.columns[name].type == "file"
        ]
        if not nodes:
            return
        system = self._session.as_system()
        system.execute(
            "insert into graph.bound (node, entity, record) select node, %s, %s "
            "from unnest(%s::text[]) as given (node) where exists "
            "(select 1 from graph.node n where n.id = given.node) on conflict do nothing",
            (self._info.key, record_id, nodes),
        )
        system.execute(
            "update graph.node set audience = '{\"everyone\": true}' "
            "where id = any(%s) and audience <> '{\"everyone\": true}'::jsonb",
            (nodes,),
        )
        system.execute(
            "update platform.file set audience = '{\"everyone\": true}' "
            "where id::text = any(%s) and audience <> '{\"everyone\": true}'::jsonb",
            ([node.removeprefix("document:") for node in nodes],),
        )

    def delete(self, record_id: str) -> None:
        started = perf_counter()
        self._writable("delete")
        session, info = self._session, self._info
        # a row lock asks the update rule: who may delete but not change only reads the row
        stored = self.lock if self._access.write else self._row
        if self._direct and self._guarded and locked(session, info, [stored(record_id)]):
            raise self._closed()
        sent = Values()
        statement = query.delete(info, sent.add(_id(record_id)), info.columns)
        stored = self._write(statement, sent, "delete")
        if stored is None:
            raise self._gone(record_id)
        changes = {
            name: {"before": stored[name], "after": None}
            for name in info.fields
            if stored[name] is not None
        }
        outbox.emit(session, info.module, info.name, "deleted", _fields(info, stored), changes)
        self._step("record.deleted", started, str(stored["id"]), changes)

    # The row as stored, locked until the transaction ends; only for someone who may change it.
    def lock(self, record_id: str) -> dict[str, Any]:
        self._writable()
        return self._row(record_id, sql.SQL(" FOR NO KEY UPDATE"))

    def _row(self, record_id: str, locking: sql.Composable = query.NOTHING) -> dict[str, Any]:
        values = Values()
        statement = query.select(self._info, self._info.columns, _is(record_id, values))
        row = self._session.execute(statement + locking, values).fetchone()
        if row is None:
            raise self._gone(record_id)
        return row

    # Every field of the record as it is now, hidden ones too: for events, never for people.
    def stored(self, record_id: str) -> dict[str, Any] | None:
        values = Values()
        statement = query.select(self._info, self._info.columns, _is(record_id, values))
        row = self._session.execute(statement, values).fetchone()
        return _fields(self._info, row) if row else None

    # The module's `on_save` code sees the record as it will be stored and what it was before
    # (None for a new one); the fields it returns or changes in the record are stored with it,
    # and what it raises refuses the write.
    def _saved(self, row: dict[str, Any], stored: Mapping[str, Any] | None) -> dict[str, Any]:
        hook = self._session.setup.saving.get(self._info.key)
        if hook is None:
            return {}
        depth = saving.get()
        if depth >= SAVING_DEPTH:
            raise ModuleMistake(
                f"The `on_save` code of `{self._info.key}` writes records whose `on_save` code "
                f"writes again, more than {SAVING_DEPTH} deep; it must not write what it is "
                "called for."
            )
        before = _fields(self._info, stored) if stored else None
        record = {**(before or dict.fromkeys(self._info.columns)), **row}
        view = dict(record)
        with _saving(depth):
            returned = hook(self._session, view, before)
        if returned is None:
            returned = {name: value for name, value in view.items() if value != record.get(name)}
        return self._given(returned, declared=True)

    def _closed(self) -> NotAvailable:
        one = self._schema.root(self._info).spec.label.one
        return NotAvailable(f"{one} ist abgeschlossen und lässt sich nicht mehr ändern.")

    def _readable_fields(self) -> frozenset[str]:
        reader, key = self._reader, self._info.key
        fields = self._schema.contracts.readable(reader, key)
        if fields is None:
            advice = self._schema.contracts.advice(reader, f"entity:{key}")
            raise ModuleMistake(f"Module `{reader}` may not read `{key}`: {advice}.")
        return fields

    # Module code that names a field of another module's entity it does not use learns how to.
    def _asked(self, names: Iterable[str | None]) -> None:
        for name in names:
            if name in self._withheld:
                raise ModuleMistake(self._withheld[name])

    def _writable(self, kind: str = "write") -> None:
        if self._foreign:
            raise ModuleMistake(
                f"Module `{self._reader}` may only read `{self._info.key}`. To change another "
                "module's records call one of its actions: "
                f"ctx.call('{self._info.module}.<action>')."
            )
        if self._session.viewer:
            raise Viewing
        allowed, refusal = {
            "create": (self._access.create, "Du darfst hier keine {many} anlegen."),
            "delete": (self._access.delete, "Du darfst {many} nicht löschen."),
            "write": (self._access.write, "Du darfst {many} nicht ändern."),
        }[kind]
        if not allowed:
            raise Forbidden(refusal.format(many=self._info.spec.label.many))

    def _step(
        self,
        kind: str,
        started: float,
        record_id: str | None = None,
        changes: Mapping[str, Mapping[str, Any]] | None = None,
        attrs: Mapping[str, Any] | None = None,
    ) -> None:
        duration = round((perf_counter() - started) * 1000)
        attrs = {**(attrs or {}), "reader": self._reader}
        info = self._info
        self._session.record(
            Step(kind, info.module, info.name, record_id, changes, duration, attrs)
        )

    # `fixed` is a filter that always holds (a list screen's own), `where` the asking person's.
    def _condition(
        self,
        where: Mapping[str, Any] | None,
        q: str | None,
        values: Values,
        fixed: Mapping[str, Any] | None = None,
    ) -> sql.Composable:
        filters = [self._resolved(fixed), self._resolved(where)]
        tests = [query.conditions(self._columns, filters, values, self._session.words())]
        if q and q.strip():
            words = self._session.setup.tunables.search_words
            tests.append(
                query.search(
                    self._schema, self._info, self._fields, q, words, values, self._session.access
                )
            )
        return sql.SQL(" AND ").join(tests)

    # A filter with `{"in": {"entity": …, "field": …, "where": …}}` (or `not_in`) asks for the
    # values of a field of other records: those the person may see, of fields they may see.
    # `depth` counts how far it has looked into other records already.
    def _resolved(self, where: Mapping[str, Any] | None, depth: int = 0) -> dict[str, Any]:
        if where is not None and not isinstance(where, Mapping):
            raise Invalid("Der Filter muss aus Feldern und Werten bestehen.")
        self._asked(where or {})
        return {
            name: {
                operator: self._other(operand, depth + 1)
                if operator in ("in", "not_in") and isinstance(operand, Mapping)
                else operand
                for operator, operand in test.items()
            }
            if isinstance(test, Mapping)
            else test
            for name, test in (where or {}).items()
        }

    def _other(self, asked: Mapping[str, Any], depth: int) -> Other:
        most = self._session.setup.tunables.nested_filters
        if depth > most:
            raise Invalid(f"Ein Filter schaut höchstens {most} Mal in andere Einträge.")
        if not {"entity", "field"} <= asked.keys() or not asked.keys() <= {
            "entity",
            "field",
            "where",
        }:
            raise Invalid("Andere Einträge werden mit „entity“, „field“ und „where“ beschrieben.")
        entity = str(asked["entity"])
        key = entity if "." in entity else f"{self._info.module}.{entity}"
        others = Records(self._session, self._schema.entity(key), reader=self._reader)
        others._asked([str(asked["field"])])
        spec = query.known(others._columns, str(asked["field"]))
        if spec.type not in ID_TYPES:
            raise Invalid(f"„{label(str(asked['field']), spec)}“ verweist auf keinen Eintrag.")
        return Other(
            self._info.table,
            others._info.table,
            str(asked["field"]),
            others._columns,
            others._resolved(asked.get("where"), depth),
        )

    # The database says for every row whether its update and delete policies let this person
    # through: the policies' own conditions, read from the catalog, never rebuilt here.
    def _can(self) -> sql.Composable:
        if self._foreign:
            return sql.SQL("")
        known = self._session.setup.known
        if ("can", self._info.key) not in known:
            table = (f"m_{self._info.module}", self._info.name)
            policies = self._session.execute(_POLICIES, table).fetchall()
            known["can", self._info.key] = sql.SQL(
                ', ({}) AS "_can_update", ({}) AS "_can_delete"'
            ).format(_allowed(policies, "UPDATE"), _allowed(policies, "DELETE"))
        return known["can", self._info.key]

    # What every row is asked with: `_can`, and the names of the people and files it points at,
    # which titles() would ask for in a statement of their own.
    def _extra(self) -> sql.Composable:
        info = self._info
        names = [
            sql.SQL(", (SELECT name FROM {} WHERE id = {}) AS {}").format(
                table,
                sql.Identifier(f"m_{info.module}", info.name, name),
                sql.Identifier(_NAME + name),
            )
            for name, spec in self._columns.items()
            if spec.type in PLATFORM_TARGETS and (table := _table(self._session, _target(spec)))
        ]
        return sql.Composed([*names, self._can()])

    def _rows(
        self,
        condition: sql.Composable,
        values: Values,
        locking: sql.Composable = query.NOTHING,
        **page: sql.Composable,
    ) -> builtins.list[dict[str, Any]]:
        statement = query.select(
            self._info, self._info.columns, condition, extra=self._extra(), **page
        )
        return self._session.execute(statement + locking, values).fetchall()

    def _shape(
        self, rows: Sequence[Mapping[str, Any]], expand: Sequence[str] = ()
    ) -> builtins.list[Record]:
        session, info = self._session, self._info
        links = {
            name: spec
            for name, spec in self._columns.items()
            if spec.type in ID_TYPES and name != "id"
        }
        found = {
            target: titles(session, target, [row[name] for row in rows for name in names])
            for target, names in _by_target(links).items()
            if target not in _NAMED
        }
        for name, spec in links.items():
            if spec.type in PLATFORM_TARGETS:
                found.setdefault(_target(spec), {}).update(
                    (str(row[name]), row[_NAME + name])
                    for row in rows
                    if row.get(_NAME + name) is not None
                )
        actions = {} if self._foreign else self._schema.record_actions(info)
        me, now = session.actor, session.now()
        closed = locked(session, info, rows) if self._guarded else ()
        # a record's name is seen wherever the record is, also by a module that uses none of it
        hidden = self._access.hidden
        # a mark that reads a field hidden from the person would tell what the field holds
        marks = [
            m for m in info.spec.marks if not expressions.fields_used(_expression(m.when)) & hidden
        ]
        records = []
        for row in rows:
            record = Record({name: _plain(row[name]) for name in self._columns})
            record.entity, record.withheld = info.key, self._withheld
            can = {step: bool(row.get(f"_can_{step}")) for step in ("update", "delete")}
            open_ = str(row["id"]) not in closed
            record["_title"] = info.title(
                _shown(info, row, [n for n in info.title_fields if n not in hidden], found, session)
            )
            record["_refs"] = {
                name: {"entity": _target(spec), "id": record[name], "title": title}
                if (title := found[_target(spec)].get(record[name])) is not None
                else None
                for name, spec in links.items()
            }
            record["_actions"] = [
                name
                for name, action in actions.items()
                if can["update"]
                and holds(action.when, row, me, now)
                and session.among(info.module, action.positions)
            ]
            record["_can"] = {step: allowed and open_ for step, allowed in can.items()}
            if mark := next((m for m in marks if holds(m.when, row, me, now)), None):
                record["_mark"] = {"label": mark.label, "tone": mark.tone}
            if not open_:
                record["_locked"] = True
            records.append(record)
        for name in expand:
            self._expand(records, name)
        return records

    def _expand(self, records: Sequence[Record], name: str) -> None:
        self._asked([name])
        spec = query.known(self._fields, name)
        if spec.type != "ref":
            raise Invalid(f"„{label(name, spec)}“ lässt sich nicht aufklappen.", field=name)
        target = self._schema.entities.get(spec.to)
        full: dict[str, Record] = {}
        if target and self._session.access(target).read:
            others = Records(self._session, target, reader=self._reader)
            values = Values()
            wanted = values.add([r[name] for r in records if r[name]])
            rows = others._rows(sql.SQL("id = ANY({}::uuid[])").format(wanted), values)
            full = {record["id"]: record for record in others._shape(rows)}
        for record in records:
            record.setdefault("_expand", {})[name] = full.get(record[name])

    def _given(self, values: Mapping[str, Any], *, declared: bool = False) -> dict[str, Any]:
        if not isinstance(values, Mapping):
            raise Invalid("Es fehlen die Werte: Feld und Inhalt.")
        given: dict[str, Any] = {}
        for name, value in values.items():
            spec = SYSTEM_FIELDS["owner"] if name == "owner" else self._info.fields.get(name)
            reason = (
                "Das Feld „{name}“ gibt es hier nicht oder es lässt sich nicht setzen."
                if spec is None
                else "„{label}“ wird berechnet und lässt sich nicht ändern."
                if spec.computed
                else "„{label}“ wird von selbst vergeben."
                if spec.auto and self._direct
                else None
            )
            if reason:
                raise Invalid(
                    reason.format(name=name, label=spec and label(name, spec)), field=name
                )
            if name in self._access.hidden and not declared:
                raise Forbidden(f"Du darfst „{label(name, spec)}“ nicht ändern.", field=name)
            if spec.readonly and self._direct and not declared and not self._moving:
                raise Invalid(
                    f"„{label(name, spec)}“ lässt sich nicht von Hand ändern.", field=name
                )
            given[name] = parse(name, spec, self._keyword(spec, value) if declared else value)
        return given

    def _keyword(self, spec: FieldSpec, value: Scalar | None) -> Any:
        return self._session.words().get((spec.type, value), value)

    def _check_targets(self, row: Mapping[str, Any]) -> None:
        for name, value in row.items():
            check_target(self._session, name, self._info.columns[name], value, self._info.module)

    def _write(self, statement: sql.Composable, values: Values, op: str) -> dict[str, Any] | None:
        try:
            with self._session.savepoint():
                return self._session.execute(statement, values).fetchone()
        except (errors.UniqueViolation, errors.ExclusionViolation, errors.CheckViolation) as error:
            raise self._broken(error) from None
        except (errors.ForeignKeyViolation, errors.RestrictViolation):
            if op == "delete":
                raise InUse from None
            raise Invalid(
                "Ein verknüpfter Eintrag wurde gerade gelöscht. Lade die Seite neu."
            ) from None
        except errors.InsufficientPrivilege:
            raise self._not_yours(op) from None
        except errors.NotNullViolation as error:
            name = error.diag.column_name or ""
            raise required(name, self._info.columns.get(name) or FieldSpec(type="text")) from None
        except errors.DataError:
            raise Invalid(
                "Ein Wert passt nicht: Er ist zu groß, zu lang oder falsch aufgebaut."
            ) from None

    # A declared rule the database refused the write for, in the module's words or in ours.
    def _broken(self, error: errors.IntegrityError) -> Invalid:
        rule = self._info.rules.get(error.diag.constraint_name or "")
        if rule is not None:
            return Invalid(
                _said(self._info, rule, detail(error.diag.message_detail)), field=rule.shown_at
            )
        if isinstance(error, errors.UniqueViolation):
            return self._taken(error)
        return Invalid("Ein Wert passt nicht: Er ist zu groß, zu lang oder falsch aufgebaut.")

    # A row the database refused to someone who may add or change only the records that name them
    # (`named:<field>`): it named someone else there.
    def _not_yours(self, op: str) -> Forbidden:
        if self._schema.root(self._info) is not self._info:
            return Forbidden()
        held = self._session.execute(
            "select auth.scopes(%s, %s) as held", (self._info.key, op)
        ).fetchone()["held"]
        named = {rule.removeprefix("named:") for rule in held if rule.startswith("named:")}
        if len(named) != 1 or len(held) != 1:
            return Forbidden()
        return Forbidden(OWN_ONLY, field=named.pop())

    def _taken(self, error: errors.UniqueViolation) -> Invalid:
        columns = self._session.execute(
            "select a.attname from pg_index i join pg_class c on c.oid = i.indexrelid "
            "join pg_namespace n on n.oid = c.relnamespace "
            "join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) "
            "where n.nspname = %s and c.relname = %s",
            (error.diag.schema_name, error.diag.constraint_name),
        ).fetchall()
        name = next((c["attname"] for c in columns if c["attname"] in self._info.fields), None)
        if name is None:
            return Invalid("Diesen Eintrag gibt es schon.")
        return Invalid(
            f"„{label(name, self._info.fields[name])}“ gibt es schon mit diesem Wert.", field=name
        )

    def _gone(self, record_id: str) -> Forbidden | NotFound:
        values = Values()
        statement = query.select(self._info, ("id",), _is(record_id, values))
        visible = self._session.execute(statement, values).fetchone()
        return Forbidden() if visible else NotFound()


@contextmanager
def _saving(depth: int) -> Iterator[None]:
    token = saving.set(depth + 1)
    try:
        yield
    finally:
        saving.reset(token)


def _number(value: Any) -> str:
    text = format(value.normalize() if isinstance(value, Decimal) else value, ",f")
    return text.replace(",", "_").replace(".", ",").replace("_", ".")


# The sentence for a refused write: the module's own (with `{total}` and `{max}` for a capacity)
# or one made from the fields' labels.
def _said(info: EntityInfo, rule: Rule, found: Mapping[str, Any]) -> str:
    numbers = {key: _number(Decimal(str(found[key]))) for key in ("total", "max") if key in found}
    if rule.message:
        return rule.message.replace("{total}", numbers.get("total", "")).replace(
            "{max}", numbers.get("max", "")
        )

    def named(fields: Iterable[str]) -> str:
        return " und ".join(f"„{label(f, info.columns[f])}“" for f in fields if f in info.columns)

    match rule.kind:
        case "unique":
            same = named(rule.unique)
            return f"Das gibt es schon: Ein anderer Eintrag hat dieselben Angaben bei {same}."
        case "no_overlap":
            per = rule.no_overlap.per
            same = f" mit derselben Angabe bei {named(per)}" if per else ""
            return f"Das überschneidet sich zeitlich mit einem anderen Eintrag{same}."
        case "check":
            return f"{named([rule.shown_at])} passt so nicht."
    return (
        f"Das ist zu viel: Zusammen wären es {numbers.get('total', '')}, möglich sind höchstens "
        f"{numbers.get('max', '')}."
    )


def _guarded(schema: Schema, info: EntityInfo) -> bool:
    above = schema.entities[f"{info.module}.{info.spec.parent}"] if info.spec.parent else None
    return bool(info.spec.locked_when) or (above is not None and _guarded(schema, above))


# The ids among `rows` whose record is closed: its own `locked_when` holds, or its parent's, or
# that one's parent's.
def locked(session: Session, info: EntityInfo, rows: Sequence[Mapping[str, Any]]) -> set[str]:
    me, now = session.actor, session.now()
    own = {
        str(row["id"])
        for row in rows
        if info.spec.locked_when and holds(info.spec.locked_when, row, me, now)
    }
    if not info.spec.parent:
        return own
    above = _under_lock(session, info, [row[info.spec.parent] for row in rows])
    return own | {str(row["id"]) for row in rows if str(row[info.spec.parent]) in above}


def _under_lock(session: Session, info: EntityInfo, parents: Sequence[Any]) -> set[str]:
    schema = session.setup.schema
    above = schema.entities[f"{info.module}.{info.spec.parent}"] if info.spec.parent else None
    wanted = list({str(parent) for parent in parents if parent})
    if above is None or not wanted or not _guarded(schema, above):
        return set()
    statement = query.select(above, above.columns, sql.SQL("id = ANY(%s::uuid[])"))
    return locked(session, above, session.execute(statement, (wanted,)).fetchall())


# Every entity, in any loaded module, that points at this record through a ref field the person
# may see, with its first few records.
def related(session: Session, info: EntityInfo, record_id: str) -> builtins.list[dict[str, Any]]:
    record = Records(session, info).get(record_id)
    groups = []
    for user, field in session.setup.schema.referencing.get(info.key, ()):
        access = session.access(user)
        if not access.read or field in access.hidden:
            continue
        records = Records(session, user)
        pointing = {field: record["id"]}
        groups.append(
            {
                "module": user.module,
                "entity": user.name,
                "via": field,
                "label": user.spec.label.many,
                "total": records.count(pointing),
                "items": records._page(pointing, limit=session.setup.tunables.related_limit),
            }
        )
    return groups


def check_target(session: Session, name: str, spec: FieldSpec, value: Any, module: str) -> None:
    if value is None or spec.type not in ID_TYPES:
        return
    table = _table(
        session, _target(spec.model_copy(update={"to": entity_key(module, spec.to or "")}))
    )
    if table is None:
        return
    statement = sql.SQL("SELECT {} AS kind FROM {} WHERE id = %s").format(
        sql.SQL("mime" if spec.images else "1"), table
    )
    found = session.execute(statement, (value,)).fetchone()
    if found is None:
        raise Invalid(
            f"„{label(name, spec)}“: Diesen Eintrag gibt es nicht (mehr) "
            "oder du darfst ihn nicht sehen.",
            field=name,
        )
    if spec.images and not str(found["kind"]).startswith("image/"):
        raise Invalid(f"„{label(name, spec)}“ nimmt nur Fotos (jpg, png).", field=name)


def titles(
    session: Session, target: str, ids: Iterable[Any], depth: int = TITLE_DEPTH
) -> dict[str, str]:
    wanted = list({str(found) for found in ids if found})
    info = session.setup.schema.entities.get(target)
    table = _table(session, target)
    if not wanted or table is None:
        return {}
    if info is None:
        named = sql.SQL("SELECT id, name FROM {} WHERE id = ANY(%s::uuid[])").format(table)
        return {str(row["id"]): row["name"] for row in session.execute(named, (wanted,))}
    hidden = session.access(info).hidden
    names = [name for name in info.title_fields if name not in hidden]
    statement = query.select(info, ("id", *names), sql.SQL("id = ANY(%s::uuid[])"))
    rows = session.execute(statement, (wanted,)).fetchall()
    links = {name: info.fields[name] for name in names if info.fields[name].type in ID_TYPES}
    found = {
        linked: titles(session, linked, [row[n] for row in rows for n in fields], depth - 1)
        for linked, fields in (_by_target(links) if depth > 1 else {}).items()
    }
    return {str(row["id"]): info.title(_shown(info, row, names, found, session)) for row in rows}


def _shown(
    info: EntityInfo,
    row: Mapping[str, Any],
    names: Iterable[str],
    found: Mapping[str, Mapping[str, str]],
    session: Session,
) -> dict[str, str]:
    return {
        name: found.get(_target(spec), {}).get(str(row[name]), "")
        if (spec := info.columns[name]).type in ID_TYPES
        else display(spec, row[name], session.setup.zone)
        for name in names
    }


def _target(spec: FieldSpec) -> str:
    return PLATFORM_TARGETS.get(spec.type) or spec.to


# The table behind a link: an entity of a loaded module, or a platform table once it exists
# (the files part brings `platform.file`).
def _table(session: Session, target: str) -> sql.Identifier | None:
    info = session.setup.schema.entities.get(target)
    known = session.setup.known
    if info or target not in PLATFORM_TARGETS.values():
        return info.table if info else None
    if target not in known:
        there = session.execute("select to_regclass(%s) is not null as there", (target,))
        known[target] = there.fetchone()["there"]
    return sql.Identifier(*target.split(".")) if known[target] else None


def _by_target(links: Mapping[str, FieldSpec]) -> dict[str, builtins.list[str]]:
    grouped: dict[str, builtins.list[str]] = {}
    for name, spec in links.items():
        grouped.setdefault(_target(spec), []).append(name)
    return grouped


def _fields(info: EntityInfo, row: Mapping[str, Any]) -> dict[str, Any]:
    return {name: _plain(row[name]) for name in info.columns}


def _plain(value: Any) -> Any:
    return str(value) if isinstance(value, UUID) else value


# Every range once, in order: where it starts (`group`) and where the next one does (`upto`), its
# figures (a range without records counts 0 and has no other figure).
def _ranged(
    rows: Sequence[Mapping[str, Any]], ranges: query.Ranges, metrics: Sequence[Mapping[str, Any]]
) -> builtins.list[dict[str, Any]]:
    found = {row["group"]: row for row in rows}
    names = query.row_names(metrics)
    empty = {name: 0 if name == "count" or name.startswith("count_") else None for name in names}
    return [
        dict(zip(("group", "upto"), ranges.bounds(index), strict=True))
        | {name: found.get(index, empty)[name] for name in names}
        for index in range(ranges.count)
    ]


def _id(record_id: Any) -> str:
    try:
        return str(record_id if isinstance(record_id, UUID) else UUID(record_id))
    except (ValueError, TypeError, AttributeError):
        raise NotFound from None


def _is(record_id: Any, values: Values) -> sql.Composable:
    return sql.SQL("id = {}").format(values.add(_id(record_id)))


def _allowed(policies: Sequence[Mapping[str, Any]], command: str) -> sql.Composable:
    conditions = {
        kind: [
            f"({policy['qual'].replace('%', '%%')})"
            for policy in policies
            if policy["cmd"] in (command, "ALL") and policy["permissive"] == kind and policy["qual"]
        ]
        for kind in ("PERMISSIVE", "RESTRICTIVE")
    }
    if not conditions["PERMISSIVE"]:
        return query.FALSE
    allowed = f"({' OR '.join(conditions['PERMISSIVE'])})"
    return sql.SQL(" AND ".join([allowed, *conditions["RESTRICTIVE"]]))


@cache
def _expression(text: str) -> expressions.Expr:
    return expressions.parse(text)


def holds(when: str | None, row: Mapping[str, Any], me: str | None, now: datetime) -> bool:
    return when is None or expressions.evaluate(_expression(when), row, me=me, now=now)
