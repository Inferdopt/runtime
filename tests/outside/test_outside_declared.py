from __future__ import annotations

import io
from pathlib import Path

import pytest

from module_platform.files.store import upload
from module_platform.graph.knowledge import Ref
from module_platform.graph.structure import build
from module_platform.manifest.loading import load_capabilities, load_modules
from module_platform.manifest.validate import validate
from module_platform.sdk.testing import Org

PACKAGE = Path(__file__).parent / "fixtures"

HITS = {
    "Grünpflege Köln": [
        {"title": "Pflege Stadtpark", "url": "https://v.example/1", "snippet": "…",
         "published": "2026-11-21"},
        {"title": "Baumschnitt", "url": "https://v.example/2", "snippet": "…",
         "published": "vor 5 Tagen"},
    ],
    "Spielplatz Ausschreibung": [
        {"title": "Pflege Stadtpark", "url": "https://v.example/1", "snippet": "…",
         "published": None},
    ],
}  # fmt: skip


def test_a_declared_watch_searches_each_line_and_keeps_what_is_new(radar: Org) -> None:
    calls = radar.web(search=lambda query, **given: HITS[query])
    radar.settings("radar", terms="Grünpflege Köln\n\nSpielplatz Ausschreibung\n")
    assert radar.system().action("find_tenders")["message"] == "2 neu gefunden."
    assert radar.system().action("find_tenders")["message"] == "0 neu gefunden."
    kept = radar.admin().records("finding").list(sort="title")
    assert [(f["title"], f["published"]) for f in kept] == [
        ("Baumschnitt", "vor 5 Tagen"),
        ("Pflege Stadtpark", "2026-11-21"),
    ]
    assert [(c["query"], c["news"], c["recency"]) for c in calls[:2]] == [
        ("Grünpflege Köln", True, "day"),
        ("Spielplatz Ausschreibung", True, "day"),
    ]


def test_a_declared_mail_goes_to_the_address_of_the_record_it_points_at(radar: Org, sales) -> None:
    supplier = sales.records("supplier").create(
        {"name": "Grün & Co", "email": "einkauf@gruen.example"}
    )
    note = sales.records("note").create(
        {"number": "LS-7", "supplier": supplier["id"], "total": "312.4"}
    )
    with radar.runtime.session(sales.token) as session:
        upload(session, "ls7.pdf", io.BytesIO(b"%PDF-1.4"), [Ref("radar.note", note["id"])])
    sales.action("send_note", note["id"])
    (mail,) = radar.mails()
    assert (mail["to"], mail["outside"], mail["subject"]) == (
        "einkauf@gruen.example",
        True,
        "Lieferschein LS-7",
    )
    assert mail["text"] == "Hallo Grün & Co,\n\nanbei der Lieferschein LS-7 über 312,40 €."
    assert len(mail["files"]) == 1


@pytest.mark.parametrize(
    ("change", "said"),
    [
        ({"web": None}, "declare `web"),
        ({"watch_setting": "report_to"}, "must be a text setting"),
        ({"mail_to": "number"}, "is not a person or e-mail field of `radar.note`"),
        ({"mail_text": "{nothing}"}, "nothing"),
    ],
)
def test_declared_effects_are_checked(change, said) -> None:
    radar = load_modules(PACKAGE)["radar"]
    find, send = radar.actions["find_tenders"], radar.actions["send_note"]
    if "watch_setting" in change:
        find = find.model_copy(
            update={"watch": find.watch.model_copy(update={"setting": change["watch_setting"]})}
        )
    if "mail_to" in change:
        send = send.model_copy(
            update={"mail": send.mail.model_copy(update={"to": (change["mail_to"],)})}
        )
    if "mail_text" in change:
        send = send.model_copy(
            update={"mail": send.mail.model_copy(update={"text": change["mail_text"]})}
        )
    changed = radar.model_copy(
        update={"actions": {**radar.actions, "find_tenders": find, "send_note": send}}
        | ({"web": None} if "web" in change else {})
    )
    problems = [
        p.message for p in validate({"radar": changed, "quiet": load_modules(PACKAGE)["quiet"]}, {})
    ]
    assert any(said in problem for problem in problems), problems


# The graph's structure layer knows who reaches outside: the web, mail outside, a watch's records.
def test_the_structure_names_what_reaches_outside() -> None:
    declared = build(load_modules(PACKAGE), load_capabilities(PACKAGE))
    assert declared.nodes["connector:web"].label == "Öffentliches Internet"
    assert declared.nodes["connector:mail"].label == "E-Mail nach außen"
    for edge in (
        "module:radar uses connector:web",
        "module:radar uses connector:mail",
        "action:radar.find_tenders uses connector:web",
        "action:radar.find_tenders writes entity:radar.finding",
    ):
        assert edge in declared.edges
    assert declared.nodes["action:radar.send_note"].props["mails"] == ["supplier.email"]
