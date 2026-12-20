from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from module_platform.data.errors import NotFound
from module_platform.data.records import Records
from module_platform.data.session import Session
from module_platform.manifest.models import CalendarScreen
from module_platform.runtime.http import Signed, admit, reply
from module_platform.settings import load_settings

router = APIRouter()
NO_FEED = "Diesen Kalender kann man nicht abonnieren."
GONE = "Dieses Abo gibt es nicht mehr."
_MINE = """
select id::text, module, screen, created_at from platform.calendar_feed
where person = (select auth.person()) and revoked_at is null order by created_at desc
"""
_STANDING = """
select 1 from platform.calendar_feed
where id = %s and person = (select auth.person()) and module = %s and screen = %s
  and revoked_at is null
"""


# A calendar screen that may be subscribed to (`feed: true`).
def _feed_screen(request: Request, module: str, screen: str) -> CalendarScreen:
    manifest = request.app.state.runtime.registry.manifests.get(module)
    found = manifest.screens.get(screen) if manifest else None
    if not isinstance(found, CalendarScreen) or not found.feed:
        raise NotFound(NO_FEED)
    return found


def _path(module: str, screen: str, feed: str) -> str:
    return f"/api/calendar/{module}/{screen}?feed={feed}"


# A calendar app's subscription: the records the screen shows this person, as iCalendar. With
# `feed` it is read through the link core signed for the person (core/links.py), and only while
# the subscription stands; without it the person's own session downloads the same.
@router.get("/api/calendar/{module}/{screen}")
def calendar(
    request: Request, session: Signed, module: str, screen: str, feed: str | None = None
) -> Response:
    shown = _feed_screen(request, module, screen)
    admit(session, module)
    if feed is not None:
        try:
            standing = session.execute(_STANDING, (str(UUID(feed)), module, screen)).fetchone()
        except ValueError:
            standing = None
        if standing is None:
            raise NotFound(GONE)
    title = shown.title or request.app.state.runtime.registry.manifests[module].title
    text = ics(session, module, shown, title)
    headers = {
        "Content-Disposition": f'inline; filename="{screen}.ics"',
        "Cache-Control": "no-store",
    }
    return Response(text, media_type="text/calendar; charset=utf-8", headers=headers)


# A new subscription of the asking person; the shell makes the link from `path` (core's links).
@router.post("/api/calendar/{module}/{screen}/feeds")
def subscribe(request: Request, session: Signed, module: str, screen: str) -> JSONResponse:
    _feed_screen(request, module, screen)
    admit(session, module)
    made = session.execute(
        "insert into platform.calendar_feed (person, module, screen) "
        "values ((select auth.person()), %s, %s) returning id::text, created_at",
        (module, screen),
    ).fetchone()
    return reply(
        {**made, "module": module, "screen": screen, "path": _path(module, screen, made["id"])}, 201
    )


@router.get("/api/calendar/feeds")
def subscriptions(session: Signed) -> JSONResponse:
    return reply(
        [
            row | {"path": _path(row["module"], row["screen"], row["id"])}
            for row in session.execute(_MINE)
        ]
    )


# Revokes a subscription: its link answers nothing from the next fetch on.
@router.delete("/api/calendar/feeds/{feed}")
def revoke(session: Signed, feed: str) -> Response:
    try:
        done = session.execute(
            "update platform.calendar_feed set revoked_at = now() "
            "where id = %s and revoked_at is null returning id",
            (str(UUID(feed)),),
        ).fetchone()
    except ValueError:
        done = None
    if done is None:
        raise NotFound(GONE)
    return Response(status_code=204)


# The screen's records from `calendar.feed_days_back` days ago on, as the person may see them, at
# most `calendar.feed_events`: a whole day for a date, a moment in UTC for a time.
def ics(session: Session, module: str, screen: CalendarScreen, title: str) -> str:
    tunables = load_settings().calendar
    info = session.setup.schema.entity(f"{module}.{screen.entity}")
    records = Records(session, info)
    kind = info.fields[screen.start].type
    since = session.today() - timedelta(days=tunables.feed_days_back)
    where = {**screen.where, screen.start: {"gte": since.isoformat()}}
    found: list[dict[str, Any]] = []
    while len(found) < tunables.feed_events:
        page = records.list(
            where, sort=screen.start, limit=load_settings().data.max_limit, offset=len(found)
        )
        found += page
        if len(page) < load_settings().data.max_limit:
            break
    stamp = _moment(datetime.now(UTC))
    events = [
        line
        for record in found[: tunables.feed_events]
        if record.get(screen.start)
        for line in _event(record, screen, kind, stamp)
    ]
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//inferdopt//Kalender//DE",
        "CALSCALE:GREGORIAN",
        f"X-WR-CALNAME:{_text(title)}",
        *events,
        "END:VCALENDAR",
    ]
    return "".join(f"{_folded(line)}\r\n" for line in lines)


def _event(record: dict[str, Any], screen: CalendarScreen, kind: str, stamp: str) -> list[str]:
    start = record[screen.start]
    end = record.get(screen.end) if screen.end else None
    if kind == "date":
        last = end if isinstance(end, date) and end >= start else start
        times = [
            f"DTSTART;VALUE=DATE:{start:%Y%m%d}",
            f"DTEND;VALUE=DATE:{last + timedelta(days=1):%Y%m%d}",
        ]
    else:
        finish = end if isinstance(end, datetime) and end >= start else start + timedelta(hours=1)
        times = [f"DTSTART:{_moment(start)}", f"DTEND:{_moment(finish)}"]
    return [
        "BEGIN:VEVENT",
        f"UID:{record['id']}@inferdopt",
        f"DTSTAMP:{stamp}",
        *times,
        f"SUMMARY:{_text(record['_title'])}",
        "END:VEVENT",
    ]


def _moment(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


# RFC 5545: backslash, semicolon, comma and line breaks escaped in a text value.
def _text(value: Any) -> str:
    said = str(value or "")
    for plain, escaped in (
        ("\\", "\\\\"),
        (";", "\\;"),
        (",", "\\,"),
        ("\r\n", "\\n"),
        ("\n", "\\n"),
    ):
        said = said.replace(plain, escaped)
    return said


# Lines longer than 75 octets go on in the next line, which starts with a space.
def _folded(line: str) -> str:
    parts, current = [], b""
    for character in line:
        encoded = character.encode()
        if len(current) + len(encoded) > (75 if not parts else 74):
            parts.append(current.decode())
            current = b""
        current += encoded
    parts.append(current.decode())
    return "\r\n ".join(parts)
