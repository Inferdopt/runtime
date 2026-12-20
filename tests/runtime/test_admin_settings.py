from __future__ import annotations

import io
import json
from pathlib import Path
from urllib.parse import unquote

import pytest
from PIL import Image

from module_platform.manifest.models import ORGANIZATION_SETTINGS

pytest_plugins = ["admin_support"]

PROFILE, SETTINGS = "/api/admin/organization", "/api/admin/settings"


def values(shown: dict) -> dict:
    return {setting["key"]: setting["value"] for setting in shown["settings"]}


def test_the_admin_keeps_the_organizations_profile_and_everyone_reads_it(ask, passes):
    anna = passes.person("Anna")
    assert ask("GET", "/api/organization", who=anna) == dict.fromkeys(ORGANIZATION_SETTINGS, "")
    shown = ask("GET", PROFILE)
    assert shown["settings"][0] == {
        "key": "name",
        "type": "text",
        "label": "Name der Firma",
        "help": None,
        "default": None,
        "value": "",
    }
    kept = ask("PUT", PROFILE, {"name": " Sandbox GmbH ", "email": "info@sandbox.example"})
    assert values(kept) | {"name": "Sandbox GmbH", "email": "info@sandbox.example"} == values(kept)
    assert ask("GET", "/api/organization", who=anna)["name"] == "Sandbox GmbH"
    assert values(ask("PUT", PROFILE, {"email": ""}))["email"] == ""
    for body, field, message in (
        ({"email": "keine adresse"}, "email", "„E-Mail“ sieht nicht wie eine E-Mail-Adresse aus."),
        ({"telex": "1"}, "telex", "Die Einstellung „telex“ gibt es hier nicht."),
        ({"name": 5.5, "city": ["Köln"]}, "city", "„Ort“ muss ein Text sein."),
    ):
        error = ask("PUT", PROFILE, body, status=422)["error"]
        assert (error["field"], error["message"]) == (field, message)
    assert values(ask("GET", PROFILE)) == dict.fromkeys(ORGANIZATION_SETTINGS, "") | {
        "name": "Sandbox GmbH"
    }


@pytest.mark.parametrize(
    ("key", "given", "kept"),
    [
        ("fax", "089 1234-99", "089 1234-99"),
        ("website", "www.muster.example", "https://www.muster.example"),
        ("seat", "München", "München"),
        ("register", "HRB 92533, Amtsgericht München", "HRB 92533, Amtsgericht München"),
        (
            "managing_directors",
            "Walter Eppeneder, Hans Kammeijer",
            "Walter Eppeneder, Hans Kammeijer",
        ),
    ],
)
def test_the_admin_keeps_the_company_facts_and_only_the_admin(ask, passes, key, given, kept):
    anna = passes.person("Anna")
    ask("PUT", PROFILE, {key: given}, who=anna, status=403)
    assert values(ask("PUT", PROFILE, {key: given}))[key] == kept
    assert ask("GET", "/api/organization", who=anna)[key] == kept


def _picture(kind: str) -> bytes:
    written = io.BytesIO()
    Image.new("RGB", (60, 20), (20, 40, 90)).save(written, kind)
    return written.getvalue()


# How the file comes that is offered as the logo: (name, content, the upload's form) or a text.
LOGOS = {
    "png": ("logo.png", _picture("PNG"), {}),
    "jpeg": ("logo.jpg", _picture("JPEG"), {}),
    "pdf": ("logo.pdf", b"%PDF-1.4 nothing", {}),
    "only mine": ("logo.png", _picture("PNG"), {"audience": json.dumps("me")}),
    "a record's": ("logo.png", _picture("PNG"), "record"),
}
REFUSED = "Als Logo geht ein Bild (PNG oder JPEG), das alle sehen."


@pytest.mark.parametrize(
    ("logo", "message"),
    [
        ("png", None),
        ("jpeg", None),
        ("pdf", REFUSED),
        ("only mine", REFUSED),
        ("a record's", REFUSED),
        ("not a file", "Die Datei in „Logo“ passt nicht."),
    ],
)
def test_the_logo_is_a_picture_everyone_reads(ask, api, boss, passes, logo, message):
    file_id = logo
    if logo in LOGOS:
        name, content, form = LOGOS[logo]
        if form == "record":
            customer = ask("POST", "/api/data/customers/customer", {"name": "Alt GmbH"}, status=201)
            form = {"about": json.dumps([{"entity": "customers.customer", "id": customer["id"]}])}
        uploaded = api(boss, "POST", "/api/files", files={"file": (name, content)}, data=form)
        file_id = uploaded.json()["id"]
    if message:
        error = ask("PUT", PROFILE, {"logo": file_id}, status=422)["error"]
        assert (error["field"], error["message"]) == ("logo", message)
        assert ask("GET", "/api/organization")["logo"] == ""
        return
    anna = passes.person("Anna")
    ask("PUT", PROFILE, {"logo": file_id}, who=anna, status=403)
    assert values(ask("PUT", PROFILE, {"logo": file_id}))["logo"] == file_id
    assert ask("GET", "/api/organization", who=anna)["logo"] == file_id
    assert api(anna, "GET", f"/api/files/{file_id}").content == content
    assert ask("PUT", PROFILE, {"logo": ""}) and ask("GET", "/api/organization")["logo"] == ""


def test_module_settings_are_shown_with_their_values_and_checked(ask, runtime, boss):
    shown = {entry["module"]: entry for entry in ask("GET", SETTINGS)}
    assert list(shown) == ["offers", "visits"]
    assert shown["offers"] == {
        "module": "offers",
        "title": "Angebote",
        "settings": [
            {
                "key": "validity_days",
                "type": "int",
                "label": "Gültigkeit in Tagen",
                "help": None,
                "default": 30,
                "value": 30,
            }
        ],
    }
    assert values(shown["visits"]) == {
        "company": None,
        "reminder_days": 2,
        "fee": None,
        "report": None,
    }

    kept = ask("PUT", f"{SETTINGS}/visits", {"fee": "12,5", "reminder_days": "7", "company": "A"})
    assert values(kept) == {"company": "A", "reminder_days": 7, "fee": "12.5", "report": None}
    with runtime.session(boss.token) as session:
        assert session.module_settings("visits")["reminder_days"] == 7
    # emptied, a setting is its default again
    assert values(ask("PUT", f"{SETTINGS}/visits", {"reminder_days": None, "company": ""})) == {
        "company": None,
        "reminder_days": 2,
        "fee": "12.5",
        "report": None,
    }


BUNDLED = Path(__file__).parent / "fixtures/modules/visits/templates/bericht.docx"
REPORT = f"{SETTINGS}/visits/report/file"


# A file setting downloads what is in use, so it can be changed in Word and uploaded again: the
# organization's own file, else the one that comes with the module, named after the setting.
@pytest.mark.parametrize(
    ("own", "name", "content"),
    [
        (None, "Vorlage Besuchsbericht.docx", BUNDLED.read_bytes()),
        ("Mein Bericht.docx", "Mein Bericht.docx", b"PK eigene Vorlage"),
    ],
)
def test_a_file_setting_downloads_what_is_in_use(ask, api, runtime, boss, own, name, content):
    if own:
        uploaded = api(boss, "POST", "/api/files", files={"file": (own, content)}).json()
        ask("PUT", f"{SETTINGS}/visits", {"report": uploaded["id"]})
    shown = {s["key"]: s for s in ask("GET", SETTINGS)[1]["settings"]}["report"]
    assert shown["default"] == "templates/bericht.docx"
    assert shown.get("file_name") == own
    with runtime.session(boss.token) as session:
        assert session.module_settings("visits")["report"] == shown["value"]
    got = api(boss, "GET", REPORT)
    assert (got.status_code, got.content) == (200, content)
    assert name in unquote(got.headers["content-disposition"])
    assert got.headers["content-disposition"].startswith("attachment")
    # the module's own file is taken again
    assert ask("PUT", f"{SETTINGS}/visits", {"report": None})
    assert api(boss, "GET", REPORT).content == BUNDLED.read_bytes()


@pytest.mark.parametrize(
    ("path", "who", "status", "message"),
    [
        (REPORT, "Anna", 403, "Das können nur Admins."),
        (f"{SETTINGS}/visits/fee/file", None, 404, "Diese Einstellung hat keine Datei."),
        (f"{SETTINGS}/customers/report/file", None, 404, "Hier gibt es nichts einzustellen."),
    ],
)
def test_a_file_setting_is_downloaded_by_who_decides_it(
    ask, passes, boss, path, who, status, message
):
    person = passes.person(who) if who else boss
    assert ask("GET", path, who=person, status=status)["error"]["message"] == message


@pytest.mark.parametrize(
    ("module", "body", "status", "message"),
    [
        (
            "offers",
            {"validity_days": "bald"},
            422,
            "„Gültigkeit in Tagen“ muss eine ganze Zahl sein.",
        ),
        ("offers", {"discount": 3}, 422, "Die Einstellung „discount“ gibt es hier nicht."),
        ("customers", {"anything": 1}, 404, "Hier gibt es nichts einzustellen."),
        ("stock", {"anything": 1}, 404, "Hier gibt es nichts einzustellen."),
    ],
)
def test_a_setting_must_be_declared_and_fit_its_type(ask, module, body, status, message):
    assert ask("PUT", f"{SETTINGS}/{module}", body, status=status)["error"]["message"] == message
    assert values(ask("GET", SETTINGS)[0]) == {"validity_days": 30}


def test_an_admin_who_is_switched_off_is_no_admin(ask, passes):
    second = passes.admin("Zoe")
    ask("GET", "/api/admin/people", who=second)
    ask("PATCH", f"/api/admin/people/{second.id}", {"active": False})
    ask("GET", "/api/admin/people", who=second, status=401)
    ask("PUT", PROFILE, {"city": "Köln"}, who=second, status=401)
    assert ask("GET", "/api/organization")["city"] == ""


# The data move writes as an admin with `X-Move: 1`: read-only fields are taken as given (a
# decided claim stays decided), the step and the events say it was moved; nobody else may.
def test_an_admins_data_move_writes_read_only_fields_and_says_so(api, boss, passes, owner_conn):
    customer = api(boss, "POST", "/api/data/customers/customer", json={"name": "Alt GmbH"}).json()
    body = {"customer": customer["id"], "sent_at": "2026-10-01T09:00:00+00:00"}
    refused = api(boss, "POST", "/api/data/offers/offer", json=body)
    assert refused.status_code == 422
    moved = api(boss, "POST", "/api/data/offers/offer", json=body, headers={"X-Move": "1"})
    assert moved.status_code == 201, moved.text
    assert moved.json()["sent_at"].startswith("2026-10-01T09:00:00")
    logged = owner_conn.execute(
        "select attrs from activity.event where type = 'record.created' and attrs ? 'moved'"
    ).fetchone()
    assert logged["attrs"]["moved"] is True
    # its events say so too, so a listener can leave a moved record as it came
    announced = owner_conn.execute(
        "select entity, moved from platform.event where name like '%.created' order by time"
    ).fetchall()
    assert [(e["entity"], e["moved"]) for e in announced] == [("customer", False), ("offer", True)]
    anna = passes.person("Anna", positions=("Vertrieb",))
    others = api(anna, "POST", "/api/data/offers/offer", json=body, headers={"X-Move": "1"})
    assert others.status_code == 403
