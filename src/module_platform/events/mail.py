from __future__ import annotations

import base64
from collections.abc import Iterable, Mapping, Sequence
from contextvars import ContextVar
from datetime import timedelta
from typing import TYPE_CHECKING, Any
from uuid import UUID

from module_platform.data.errors import Invalid, ModuleMistake, NotAvailable, Viewing
from module_platform.data.records import Records
from module_platform.data.session import Session
from module_platform.data.values import parse
from module_platform.files.store import FileRef, find, named, place
from module_platform.manifest.models import FieldSpec, Manifest
from module_platform.sdk.outside import Call, answered
from module_platform.settings import load_settings

if TYPE_CHECKING:
    from module_platform.runtime.state import Runtime

_ADDRESS = FieldSpec(type="email", label="E-Mail")
EVERYONE = "everyone"
POSITION = "position:"
NO_ADDRESS = "Es fehlt die E-Mail-Adresse, an die die Nachricht gehen soll."
TOO_MANY = "Das sind mehr als {most} Empfänger auf einmal. Schick die E-Mail an weniger Leute."
NO_POSITION = "Die Rolle „{name}“ gibt es in eurer Firma nicht."
NOT_IN_RECORD = (
    "An {address} schickt die App nichts: an Adressen außerhalb der Firma geht eine E-Mail nur, "
    "wenn die Adresse im Datensatz steht, zu dem die E-Mail gehört."
)
TOO_LARGE = "Die angehängten Dateien sind zusammen zu groß für eine E-Mail."
# Mail to addresses outside the organization is switched off for the whole platform (platform.yaml
# `mail.outside`, written by core into every database as the setting `mail_outside`).
NO_MAILBOX = (
    "Verbinde zuerst dein Postfach (Outlook oder Gmail) unter „Verbindungen“. Dann geht die "
    "E-Mail von deiner Adresse an den Kunden."
)
NO_SENDER = "Diese E-Mail geht vom Postfach der Person aus, die sie sendet; hier sendet niemand."
OUTSIDE_OFF = (
    "An {address} geht keine E-Mail: An Adressen außerhalb der Firma kann die App noch nichts "
    "schicken. E-Mails gehen nur an die Leute, die in inferdopt zu eurer Firma gehören."
)
_OUTSIDE_ON = "select value from platform.setting where scope = 'platform' and key = 'mail_outside'"
# RFC 2606 keeps these for invented addresses (as the platform's backend does): the people
# of tests, of demos and of the Sandbox's seed. Core keeps such a mail and sends nothing.
RESERVED_TOP_LEVEL_DOMAINS = (".example", ".test", ".invalid", ".localhost")
RESERVED_DOMAINS = ("example.com", "example.org", "example.net")
INVENTED = "Nicht verschickt: Die Adresse ist erfunden, ihre Domain ist für Beispiele reserviert."
# The addresses the person typed into the action that runs now (runtime/actions.py): an outside
# address they chose themselves may be mailed.
typed: ContextVar[set[str]] = ContextVar("typed", default=set())  # noqa: B039
# Team accounts (inferdopt's own people, silent in a customer's organization) are no colleagues:
# nobody picks them, positions and "everyone" leave them out; named by id they are still reached.
_PEOPLE = "select id::text, name, email from platform.person where active and not team"
# A position by its name in the organization, or by a module's name for it (position_alias).
_POSITION = """
select p.id from platform.position p where lower(p.name) = lower(%(name)s)
union select a.position_id from platform.position_alias a where lower(a.name) = lower(%(name)s)
"""
_HOLDERS = (
    _PEOPLE + " and id in (select h.person_id from platform.person_position h "
    f"where h.position_id in ({_POSITION}))"
)
_PERSON = "select id::text, name, email from platform.person where active and id = %s"
_BY_ADDRESS = "select id::text from platform.person where active and lower(email) = lower(%s)"
_INSERT = """
insert into platform.mail (module, actor, recipient, person, outside, subject, text, html,
                           about_entity, about_id, reply_to, link, files)
values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
"""


# The people of the organization module code may name: everyone, or the holders of a position,
# never team accounts.
# Who holds a position is looked up as the system: a person reads only the positions they hold,
# and a mail their step sends to `position:Bauleitung` must still reach whoever holds it.
def people(session: Session, position: str | None = None) -> list[dict[str, str]]:
    if position is None:
        return session.execute(_PEOPLE + " order by name, id").fetchall()
    system = session.as_system()
    if system.execute(_POSITION, {"name": position}).fetchone() is None:
        raise Invalid(NO_POSITION.format(name=position))
    return system.execute(_HOLDERS + " order by name, id", {"name": position}).fetchall()


# Queues one mail per recipient. `to` names people of the organization (a person's id, their
# address, "position:<name>", "everyone") or outside addresses; an outside address must stand
# in an e-mail field of `about` or of a record `about` points at, as this step may read it, be
# typed by the person into the action that runs, or be set by an admin in one of the module's
# e-mail settings or the organization's profile; and the module must declare outside mail.
# In a draft nothing leaves (deliver_next).
def queue(
    session: Session,
    module: str,
    to: str | Sequence[str],
    subject: str,
    text: str,
    html: str | None = None,
    about: Mapping[str, Any] | None = None,
    files: Sequence[FileRef] = (),
) -> int:
    if session.viewer:
        raise Viewing
    if about is not None and not getattr(about, "entity", None):
        raise ModuleMistake(
            "`about` must be a record as `ctx.records(...)` returns it, not a hand-made dict."
        )
    tunables = load_settings().mail
    names = [to] if isinstance(to, str) or to is None else list(to)
    if not names:
        raise Invalid(NO_ADDRESS)
    found: dict[str, tuple[str | None, bool]] = {}
    for name in names:
        for address, person in _recipients(session, name):
            found.setdefault(address.lower(), (person, person is None))
    if len(found) > tunables.max_recipients:
        raise NotAvailable(TOO_MANY.format(most=tunables.max_recipients))
    outside = [address for address, (_, far) in found.items() if far]
    manifest = session.setup.schema.manifests[module]
    if outside:
        _outside_allowed(session, manifest, module, outside, about)
        sent_out = any(not invented(address) for address in outside)
        if (
            sent_out
            and manifest.mail
            and manifest.mail.outside
            and manifest.mail.outside.sender == "person"
        ):
            _mailbox_linked(session, module)
    attached = _attachments(session, files, tunables.attachments_max_bytes)
    reply_to = _address_of(session, session.actor) or session.organization()["email"] or None
    link = _link(session, about)
    for address, (person, far) in found.items():
        session.execute(
            _INSERT,
            (
                module, session.actor, address, person, far, subject, text, html,
                about.entity if about else None, about["id"] if about else None,
                reply_to, link, attached,
            ),
        )  # fmt: skip
    return len(found)


# A module that mails customers from the acting person's own mailbox (`sender: person`) asks core
# first whether that person linked one; without it the step stops with what to do. Core keeps a
# mail to an invented address unsent, so that one needs no mailbox.
def _mailbox_linked(session: Session, module: str) -> None:
    if not session.actor:
        raise NotAvailable(NO_SENDER)
    found = answered(Call.of("mailbox", module, person=str(session.actor)), "ctx.mail.send")
    if not found.get("linked"):
        raise NotAvailable(NO_MAILBOX)


def _recipients(session: Session, name: Any) -> Iterable[tuple[str, str | None]]:
    if not isinstance(name, str) or not name.strip():
        raise Invalid(NO_ADDRESS)
    name = name.strip()
    if name == EVERYONE:
        return [(row["email"], row["id"]) for row in people(session)]
    if name.startswith(POSITION):
        return [(row["email"], row["id"]) for row in people(session, name[len(POSITION) :])]
    if _is_id(name):
        row = session.execute(_PERSON, (name,)).fetchone()
        return [(row["email"], row["id"])] if row else []
    address = parse("to", _ADDRESS, name)
    if not address:
        raise Invalid(NO_ADDRESS)
    colleague = session.execute(_BY_ADDRESS, (address,)).fetchone()
    return [(address, colleague["id"] if colleague else None)]


def invented(address: str) -> bool:
    domain = f".{address.rpartition('@')[2].strip().lower().rstrip('.')}"
    return domain.endswith(RESERVED_TOP_LEVEL_DOMAINS) or domain.endswith(
        tuple(f".{reserved}" for reserved in RESERVED_DOMAINS)
    )


def _is_id(text: str) -> bool:
    try:
        UUID(text)
    except ValueError:
        return False
    return True


def _outside_allowed(
    session: Session,
    manifest: Manifest,
    module: str,
    addresses: Sequence[str],
    about: Mapping[str, Any] | None,
) -> None:
    if manifest.mail is None or manifest.mail.outside is None:
        raise ModuleMistake(
            f"Module `{module}` mails an address outside the organization without declaring it: "
            "add `mail: {outside: {purpose: <why, in German>}}` to module.yaml."
        )
    stated = session.execute(_OUTSIDE_ON).fetchone()
    if not (load_settings().mail.outside if stated is None else stated["value"]):
        real = [address for address in addresses if not invented(address)]
        if real:
            raise Invalid(OUTSIDE_OFF.format(address=real[0]))
    settings = session.module_settings(module)
    chosen = {_email(settings[name]) for name, spec in manifest.settings.items()
              if spec.type == "email"} | {_email(session.organization()["email"])}  # fmt: skip
    known = chosen | typed.get() | (_record_addresses(session, module, about) if about else set())
    for address in addresses:
        if address not in known:
            raise Invalid(NOT_IN_RECORD.format(address=address))


# The addresses in the e-mail fields of the record and of the records its references point
# at, read anew with this step's rights, so an address code made up is not among them.
def _record_addresses(session: Session, module: str, about: Mapping[str, Any]) -> set[str]:
    schema = session.setup.schema
    info = schema.entity(about.entity)  # type: ignore[attr-defined]
    record = Records(session, info, reader=module).get(about["id"])
    found = {_email(dict.get(record, name)) for name, spec in info.fields.items()
             if spec.type == "email"}  # fmt: skip
    for name, spec in info.fields.items():
        target = dict.get(record, name)
        if spec.type != "ref" or not target or spec.to not in schema.entities:
            continue
        linked = schema.entity(spec.to)
        emails = [field for field, kind in linked.fields.items() if kind.type == "email"]
        if not emails:
            continue
        try:
            other = Records(session, linked, reader=module).get(target)
        except (ModuleMistake, LookupError, Invalid):
            continue
        found |= {_email(dict.get(other, field)) for field in emails}
    return {address for address in found if address}


def _email(value: Any) -> str:
    return value.strip().lower() if isinstance(value, str) else ""


# Files of records this step may see, each by its id or as `ctx.files`/`ctx.documents` gave it.
def _attachments(session: Session, files: Sequence[FileRef], most: int) -> list[str]:
    found = [find(session, named(file, "ctx.mail.send"), quiet=True)[0] for file in files]
    if sum(file["size"] for file in found) > most:
        raise Invalid(TOO_LARGE)
    return [file["id"] for file in found]


def _address_of(session: Session, person: str | None) -> str | None:
    if person is None:
        return None
    row = session.execute(_PERSON, (person,)).fetchone()
    return row["email"] if row else None


# The record's place in the app, for a button in the mail: its module's record screen.
def _link(session: Session, about: Mapping[str, Any] | None) -> str | None:
    if about is None:
        return None
    info = session.setup.schema.entity(about.entity)  # type: ignore[attr-defined]
    if info.spec.parent:
        return None
    manifest = session.setup.schema.manifests[info.module]
    screen = next(
        (name for name, s in manifest.screens.items()
         if s.kind == "record" and s.entity == info.name),
        f"{info.name}_record",
    )  # fmt: skip
    return f"/m/{info.module}/{screen}/{about['id']}"


_NEXT = (
    "select * from platform.mail where status = 'queued' and (next_at is null or next_at <= now())"
    " order by id limit 1 for update skip locked"
)
_DRAFT = (
    "select value = '\"draft\"' as draft from platform.setting "
    "where scope = 'platform' and key = 'slot_role'"
)
_FINISH = (
    "update platform.mail set status = %s, sender = %s, error = %s, finished_at = now() "
    "where id = %s"
)
_LATER = "update platform.mail set tries = tries + 1, next_at = %s, error = %s where id = %s"
_FILES = "select id::text, name, mime, hash from platform.file where id = any(%s)"


# Takes one queued mail and hands it to core's door; a runtime without one keeps it. In a
# draft, nothing leaves: the mail is kept as `held`. Core refusing a mail fails it with the
# reason, a mail to an invented address is kept as `invented`; core not reachable keeps it queued
# for the next pause of `mail.retry_seconds`.
def deliver_next(runtime: Runtime, system: Session) -> bool:
    mail = system.execute(_NEXT).fetchone()
    if mail is None:
        return False
    marked = system.execute(_DRAFT).fetchone()
    if runtime.config.slot_role == "draft" or (marked and marked["draft"]):
        system.execute(_FINISH, ("held", None, None, mail["id"]))
        return True
    try:
        told = runtime.door.call("mail", _sent(runtime, system, mail))
    except NotAvailable as refused:
        pauses = runtime.settings.mail.retry_seconds
        if mail["tries"] >= len(pauses):
            system.execute(_FINISH, ("failed", "core", refused.message, mail["id"]))
        else:
            later = system.now() + timedelta(seconds=pauses[mail["tries"]])
            system.execute(_LATER, (later, refused.message, mail["id"]))
        return True
    status = "delivered" if told.get("sent") else "invented" if told.get("invented") else "failed"
    system.execute(_FINISH, (status, told.get("sender", "core"), told.get("reason"), mail["id"]))
    return True


def _sent(runtime: Runtime, system: Session, mail: Mapping[str, Any]) -> dict[str, Any]:
    files = system.execute(_FILES, (list(mail["files"]),)).fetchall()
    return {
        "module": mail["module"],
        "id": str(mail["id"]),
        "to": mail["recipient"],
        "person": mail["person"] and str(mail["person"]),
        "actor": mail["actor"] and str(mail["actor"]),
        "outside": mail["outside"],
        "subject": mail["subject"],
        "text": mail["text"],
        "html": mail["html"],
        "reply_to": mail["reply_to"],
        "link": mail["link"],
        "about": {"entity": mail["about_entity"], "id": str(mail["about_id"])}
        if mail["about_id"]
        else None,
        "files": [
            {
                "name": file["name"],
                "mime": file["mime"],
                "content": base64.b64encode(place(system, file["hash"]).read_bytes()).decode(
                    "ascii"
                ),
            }
            for file in files
        ],
    }


def mails(session: Session, limit: int) -> list[dict[str, Any]]:
    rows = session.execute(
        'select id, created_at, module, actor, recipient as "to", person, outside, subject, text, '
        "html, about_entity, about_id, reply_to, link, files, status, sender, error, finished_at "
        "from platform.mail order by id limit %s",
        (limit,),
    )
    return [
        {
            **row,
            "id": str(row["id"]),
            "person": row["person"] and str(row["person"]),
            "about_id": row["about_id"] and str(row["about_id"]),
            "files": [str(file) for file in row["files"]],
        }
        for row in rows
    ]
