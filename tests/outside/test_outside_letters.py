from __future__ import annotations

import base64
from collections.abc import Iterator
from datetime import datetime
from pathlib import Path

import pytest

from module_platform.sdk.testing import Org, Person

PACKAGE = Path(__file__).parent / "fixtures"
PREVIEW = "/api/admin/settings/letters/template/preview"


@pytest.fixture
def letters(radar: Org, org, tmp_path) -> Iterator[Org]:
    opened = Org(org, "letters", PACKAGE, tmp_path / "letter-files")
    yield opened
    opened.close()


@pytest.fixture
def boss(letters: Org) -> Person:
    return letters.admin("Bea Boss")


def _preview(letters: Org, who: Person, body: dict, status: int = 200) -> dict:
    answer = letters.client.post(PREVIEW, json=body, headers={"X-Pass": who.token})
    assert answer.status_code == status, answer.text
    return answer.json()


# The settings name the template's texts and the action that prints it; the preview fills the
# template with the texts as typed and keeps nothing: not the texts, not the PDF on the record.
def test_a_document_is_previewed_with_its_texts_as_typed_and_nothing_is_kept(letters, boss):
    letter = boss.records("letter").create({"name": "Anna"})
    shown = letters.client.get("/api/admin/settings", headers={"X-Pass": boss.token}).json()
    template = next(s for s in shown[0]["settings"] if s["key"] == "template")
    assert (template["texts"], template["print"], template["example"]) == (
        ["greeting"],
        "print_letter",
        {},
    )
    meta = boss.meta()["modules"]["letters"]["actions"]["print_letter"]
    assert meta["document"] is True

    made = _preview(letters, boss, {"record_id": letter["id"], "texts": {"greeting": "Moin"}})
    assert made["name"] == "Brief an Anna.pdf"
    assert base64.b64decode(made["pdf"]).startswith(b"%PDF")
    assert "Moin Anna," in letters.door.documents[-1]["text"]
    assert boss.files(letter) == []
    again = letters.client.get("/api/admin/settings", headers={"X-Pass": boss.token}).json()
    assert {s["key"]: s["value"] for s in again[0]["settings"]}["greeting"] == "Guten Tag"
    # an emptied text is the module's own again
    _preview(letters, boss, {"record_id": letter["id"], "texts": {"greeting": ""}})
    assert "Guten Tag Anna," in letters.door.documents[-1]["text"]


@pytest.mark.parametrize(
    ("path", "texts", "status", "message"),
    [
        (PREVIEW, {"name": "x"}, 422, "„name“ steht nicht in diesem Dokument."),
        (
            "/api/admin/settings/letters/greeting/preview",
            {},
            404,
            "Zu dieser Vorlage gibt es keine Vorschau.",
        ),
    ],
)
def test_a_preview_takes_only_the_documents_texts(letters, boss, path, texts, status, message):
    letter = boss.records("letter").create({"name": "Anna"})
    answer = letters.client.post(
        path, json={"record_id": letter["id"], "texts": texts}, headers={"X-Pass": boss.token}
    )
    assert (answer.status_code, answer.json()["error"]["message"]) == (status, message)


def test_only_who_decides_the_settings_sees_a_preview(letters, boss):
    letter = boss.records("letter").create({"name": "Anna"})
    seller = letters.person(positions=["Vertrieb"], name="Vera")
    answer = _preview(letters, seller, {"record_id": letter["id"]}, status=403)
    assert answer["error"]["message"] == "Das können nur Admins."


# Records of only readonly fields come from module code: nobody is offered adding one, not an admin.
def test_a_record_of_readonly_fields_is_not_offered_for_adding(letters, boss):
    entities = boss.meta()["modules"]["letters"]["entities"]
    added = {name: entity["can"]["create"] for name, entity in entities.items()}
    assert added == {"letter": True, "dispatch": False}


# Where an action leads on, its answer says so: the record its code made and gave back, or the
# moment after which what its listeners make counts (the shell waits for that record, opens it).
def test_an_action_names_the_record_it_made_and_when_its_listeners_follow(letters, boss):
    letter = boss.records("letter").create({"name": "Anna"})
    copied = boss.action("copy_letter", letter["id"])
    assert copied["opens"]["entity"] == "letters.letter"
    assert copied["opens"]["id"] not in (None, letter["id"])
    sent = boss.action("send_letter", letter["id"])
    assert isinstance(sent["follows"], datetime)
    printed = boss.action("print_letter", letter["id"])
    leads = [{"opens", "follows"} & set(answer) for answer in (copied, sent, printed)]
    assert leads == [{"opens"}, {"follows"}, set()]


# Like a draft, a preview writes nothing to the outside: the action that prints the document runs,
# its write through a connector is held; run for real, the write goes out.
def test_a_preview_writes_nothing_outside(letters, boss):
    letter = boss.records("letter").create({"name": "Anna"})
    calls = letters.connector("lexware", {"LEXWARE_MARK_PRINTED": {"marked": True}})
    _preview(letters, boss, {"record_id": letter["id"], "texts": {"greeting": "Moin"}})
    assert [call for call in calls if call["kind"] == "connector"] == []
    boss.action("print_letter", letter["id"])
    written = [call for call in calls if call["kind"] == "connector"]
    assert [(call["action"], call["mode"]) for call in written] == [
        ("LEXWARE_MARK_PRINTED", "write")
    ]
