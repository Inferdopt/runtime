from __future__ import annotations

import io
import json
import os
import shutil
import time
from types import SimpleNamespace

import pytest
from foundation_support import picture

from module_platform.data.errors import Invalid
from module_platform.files import store
from module_platform.files.extract import sections
from module_platform.settings import load_settings

CONTRACT = (
    "Rahmenvertrag über Wartung\n\nDie Schmidt AG tritt als Subunternehmer auf.\n\n"
    "Das Zahlungsziel beträgt 30 Tage netto."
)


# A PDF with one line of text per page, small enough to write by hand.
def pdf(*pages: str) -> bytes:
    kids = " ".join(f"{3 + 2 * n} 0 R" for n in range(len(pages)))
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Kids [{kids}] /Count {len(pages)} >>",
    ]
    for n, text in enumerate(pages):
        stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode("cp1252")
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {4 + 2 * n} 0 R "
            "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica "
            "/Encoding /WinAnsiEncoding >> >> >> >>"
        )
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream")
    body, offsets = b"%PDF-1.4\n", []
    for number, content in enumerate(objects, start=1):
        offsets.append(len(body))
        content = content if isinstance(content, bytes) else content.encode()
        body += f"{number} 0 obj\n".encode() + content + b"\nendobj\n"
    table = "".join(f"{offset:010d} 00000 n \n" for offset in offsets)
    trailer = f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{len(body)}\n%%EOF"
    return body + f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n{table}{trailer}".encode()


@pytest.fixture
def upload(api):
    def send(signed, name, content, about=(), audience=None):
        form = {"about": json.dumps([{"entity": e, "id": i} for e, i in about])}
        form |= {"audience": json.dumps(audience)} if audience is not None else {}
        return api(signed, "POST", "/api/files", files={"file": (name, content)}, data=form)

    return send


def test_an_upload_is_read_linked_and_found_by_who_may_see_its_record(
    ask, api, upload, work, sales, bob, boss, mueller, schmidt, files_folder
):
    on_mueller = [("customers.customer", mueller["id"])]
    kept = upload(sales, "Rahmenvertrag.txt", CONTRACT.encode(), on_mueller)
    assert (kept.status_code, kept.json() | {"id": ""}) == (
        201,
        {
            "id": "",
            "name": "Rahmenvertrag.txt",
            "size": len(CONTRACT.encode()),
            "mime": "text/plain",
        },
    )
    file = kept.json()["id"]
    under = "/api/documents?about=customers.customer:"
    assert ask(sales, "GET", under + mueller["id"])[0]["state"] == "pending"
    assert ask(sales, "GET", under + schmidt["id"]) == []
    assert work() > 0

    listed = ask(sales, "GET", under + schmidt["id"])
    assert [doc | {"uploaded_at": ""} for doc in listed] == [
        {
            "id": file,
            "name": "Rahmenvertrag.txt",
            "size": len(CONTRACT.encode()),
            "mime": "text/plain",
            "uploaded_at": "",
            "uploaded_by": {"id": sales.id, "name": "Anna"},
            "width": None,
            "height": None,
            "taken_at": None,
            "original": False,
            "state": "read",
            "about": [
                {"entity": "customers.customer", "id": mueller["id"], "title": "Müller GmbH"}
            ],
            "mentions": [
                {"entity": "customers.customer", "id": schmidt["id"], "title": "Schmidt AG"}
            ],
        }
    ]
    assert ask(sales, "GET", under + mueller["id"]) == listed == ask(sales, "GET", "/api/documents")
    found = ask(sales, "GET", "/api/graph/search?q=Zahlungsziel")["results"]
    assert [(hit["id"], hit["label"], hit["link"]) for hit in found] == [
        (
            f"passage:{file}:1",
            "Rahmenvertrag.txt",
            {"kind": "record", "module": "customers", "entity": "customer", "id": mueller["id"]},
        )
    ]
    assert "Das <b>Zahlungsziel</b> beträgt 30 Tage netto" in found[0]["snippet"]
    assert api(sales, "GET", f"/api/files/{file}").content == CONTRACT.encode()

    assert ask(bob, "GET", "/api/documents") == []
    assert ask(bob, "GET", "/api/graph/search?q=Zahlungsziel") == {"results": []}
    assert ask(bob, "GET", "/api/graph/search?q=Rahmenvertrag") == {"results": []}
    assert api(bob, "GET", f"/api/files/{file}").status_code == 404
    assert api(bob, "GET", under + schmidt["id"]).json() == []
    assert len(ask(boss, "GET", "/api/graph/search?q=Zahlungsziel")["results"]) == 1
    assert len(list(files_folder.rglob("*"))) == 2
    # the content lives in the organization's database; the runtime's folder only keeps it handy
    shutil.rmtree(files_folder)
    assert api(sales, "GET", f"/api/files/{file}").content == CONTRACT.encode()
    assert api(bob, "GET", f"/api/files/{file}").status_code == 404


# The runtime keeps the files it served lately below `files.cache_bytes`: what was used longest ago
# goes first, never what was used a moment ago.
def test_the_runtime_keeps_only_the_files_it_served_lately(tmp_path, monkeypatch):
    tunables = SimpleNamespace(files=SimpleNamespace(cache_bytes=25, cache_idle_seconds=60))
    monkeypatch.setattr(store, "load_settings", lambda: tunables)
    ages = {"old": 3600, "older": 7200, "fresh": 5, "kept": 3600}
    for name, age in ages.items():
        path = tmp_path / "ab" / name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(b"x" * 10)
        os.utime(path, (time.time() - age, time.time() - age))
    store._tidy(tmp_path, tmp_path / "ab" / "kept")
    assert sorted(path.name for path in (tmp_path / "ab").iterdir()) == ["fresh", "kept"]


def test_a_pdf_becomes_passages_with_their_pages(ask, upload, work, sales, schmidt, owner_conn):
    content = pdf("Wartungsvertrag mit der Schmidt AG", "Kündigung zum Jahresende möglich")
    upload(sales, "Vertrag.PDF", content)
    work()
    passages = owner_conn.execute(
        "select text, props ->> 'page' as page, props ->> 'n' as n, label from graph.node "
        "where kind = 'passage' order by id"
    ).fetchall()
    assert passages == [
        {
            "text": "Wartungsvertrag mit der Schmidt AG",
            "page": "1",
            "n": "1",
            "label": "Vertrag.PDF",
        },
        {"text": "Kündigung zum Jahresende möglich", "page": "2", "n": "2", "label": "Vertrag.PDF"},
    ]
    listed = ask(sales, "GET", f"/api/documents?about=customers.customer:{schmidt['id']}")
    assert [(doc["name"], doc["mime"], doc["state"]) for doc in listed] == [
        ("Vertrag.PDF", "application/pdf", "read")
    ]
    found = ask(sales, "GET", "/api/graph/search?q=Kündigung&kinds=document")["results"]
    assert [(hit["kind"], hit["link"]["kind"]) for hit in found] == [("passage", "file")]


@pytest.mark.parametrize(
    ("name", "content", "state", "passages"),
    [
        ("Preise.csv", "Preis\nMüsli;3,50 €".encode("cp1252"), "read", ["Preis\nMüsli;3,50 €"]),
        ("Notiz.md", "﻿# Titel\n\nText".encode(), "read", ["# Titel\n\nText"]),
        ("Kaputt.pdf", b"%PDF-1.4 das ist keins", "unreadable", []),
        ("Foto.jpg", picture("JPEG"), "none", []),
    ],
)  # fmt: skip
def test_what_can_be_read_is_read(
    ask, upload, work, sales, owner_conn, name, content, state, passages
):
    file = upload(sales, name, content).json()["id"]
    work()
    assert [doc["state"] for doc in ask(sales, "GET", "/api/documents")] == [state]
    texts = owner_conn.execute("select text from graph.node where kind = 'passage' order by id")
    assert [row["text"] for row in texts] == passages
    assert owner_conn.execute("select count(*) as n from graph.task").fetchone()["n"] == 0
    assert ask(sales, "GET", "/api/documents")[0]["id"] == file


def test_reading_a_file_twice_leaves_one_set_of_passages(
    runtime, upload, work, sales, system, owner_conn
):
    file = upload(
        sales, "Lang.txt", ("Absatz eins. " * 200 + "\n\n" + "Absatz zwei. " * 200).encode()
    )
    work()
    with runtime.session(system.token) as session:
        store.read_file(session, file.json()["id"])
    count = owner_conn.execute("select count(*) as n from graph.node where kind = 'passage'")
    assert count.fetchone()["n"] == 4


@pytest.mark.parametrize(
    ("name", "message"),
    [
        ("virus.exe", "Diese Art von Datei lässt sich nicht hochladen."),
        ("ohne-endung", "Diese Art von Datei lässt sich nicht hochladen."),
        ("", "Es fehlt die Datei."),
    ],
)
def test_other_kinds_of_files_are_refused(upload, sales, files_folder, name, message):
    answer = upload(sales, name, b"x")
    assert answer.status_code == 422
    assert answer.json()["error"]["message"].startswith(message)
    assert not files_folder.exists()


def test_a_file_that_is_too_large_leaves_nothing_behind(files_folder):
    kept = []
    session = SimpleNamespace(setup=SimpleNamespace(files=files_folder), execute=kept.append)
    with pytest.raises(Invalid, match="zu groß"):
        store.keep(session, io.BytesIO(b"x" * 2_000_000), 1_500_000)
    assert (list(files_folder.iterdir()), kept) == ([], [])
    assert load_settings().files.max_bytes > 1_500_000


def test_an_upload_that_announces_too_much_is_refused_unread(api, sales):
    limits = load_settings()
    too_much = str(limits.files.max_bytes + limits.runtime.max_body_bytes + 1)
    answer = api(sales, "POST", "/api/files", headers={"Content-Length": too_much}, content=b"")
    assert (answer.status_code, answer.json()["error"]["code"]) == (422, "invalid")


def test_the_same_content_is_kept_once(upload, sales, files_folder, owner_conn):
    for name in ("Eins.txt", "Zwei.txt"):
        upload(sales, name, b"derselbe Inhalt")
    assert len([path for path in files_folder.rglob("*") if path.is_file()]) == 1
    assert owner_conn.execute("select count(*) as n from platform.file").fetchone()["n"] == 2


@pytest.mark.parametrize(
    ("audience", "readers"),
    [
        (None, {"anna", "carla", "bob"}),
        ("me", {"anna"}),
        ({"positions": ["Buchhaltung"]}, {"anna", "carla"}),
    ],
)
def test_a_file_without_a_record_follows_its_audience(
    ask, api, upload, passes, sales, bob, audience, readers
):
    people = {
        "anna": sales,
        "carla": passes.person("Carla", positions=("Buchhaltung",)),
        "bob": bob,
    }
    file = upload(sales, "Leitbild.txt", b"Wir sind freundlich.", audience=audience).json()["id"]
    assert {name for name, who in people.items() if ask(who, "GET", "/api/documents")} == readers
    opened = {
        name
        for name, who in people.items()
        if api(who, "GET", f"/api/files/{file}").status_code == 200
    }
    assert opened == readers


@pytest.mark.parametrize(
    ("who", "about", "status"),
    [
        ("bob", "customers.customer", 404),
        ("sales", "customers.nothing", 404),
        (None, "customers.customer", 401),
    ],
)
def test_a_file_is_attached_only_to_what_the_uploader_sees(
    request, upload, mueller, files_folder, owner_conn, who, about, status
):
    signed = request.getfixturevalue(who) if who else None
    assert upload(signed, "Brief.txt", b"Text", [(about, mueller["id"])]).status_code == status
    assert owner_conn.execute("select count(*) as n from platform.file").fetchone()["n"] == 0


def test_text_is_taken_from_the_kinds_we_read(tmp_path):
    path = tmp_path / "x.txt"
    path.write_bytes(b"Zeile\x00 eins")
    assert sections(path, "text/plain") == [(None, "Zeile eins")]
