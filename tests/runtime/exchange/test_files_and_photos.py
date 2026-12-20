from __future__ import annotations

import io
import json
import zipfile

import pytest
from PIL import Image


@pytest.fixture
def site(ask, lead):
    return ask(lead, "POST", "/api/data/sites/site", json={"name": "Ringstraße", "number": "B-1"})


def _image(content: bytes) -> Image.Image:
    return Image.open(io.BytesIO(content))


def test_a_phone_photo_is_kept_upright_smaller_and_with_when_it_was_taken(
    ask, api, upload, lead, site, photo
):
    on_site = [("sites.site", site["id"])]
    kept = upload(lead, "IMG_0001.jpg", photo(4000, 3000, turned=True), on_site)
    assert kept.status_code == 201, kept.text
    shown = api(lead, "GET", f"/api/files/{kept.json()['id']}")
    assert shown.headers["content-disposition"].startswith("inline")
    # turned a quarter as the phone said, then the longer side cut to 2000 px
    assert _image(shown.content).size == (1500, 2000)
    small = api(lead, "GET", f"/api/files/{kept.json()['id']}/thumbnail")
    assert (small.status_code, small.headers["content-type"]) == (200, "image/jpeg")
    assert max(_image(small.content).size) == 480
    listed = ask(lead, "GET", f"/api/documents?about=sites.site:{site['id']}")
    assert (listed[0]["width"], listed[0]["height"], listed[0]["original"]) == (1500, 2000, False)
    assert listed[0]["taken_at"].startswith("2026-11-20T06:45:00")


def test_a_photo_that_needs_nothing_stays_as_it_came(api, upload, lead, site, photo):
    content = photo(800, 600)
    kept = upload(lead, "klein.jpg", content, [("sites.site", site["id"])]).json()
    assert api(lead, "GET", f"/api/files/{kept['id']}").content == content


# Munich, Marienplatz: 48° 8' 13.2" N, 11° 34' 31.2" E
MARIENPLATZ = ((48, 8, 13.2), "N", (11, 34, 31.2), "E")


def test_where_a_photo_was_taken_is_kept_beside_it_and_out_of_what_is_downloaded(
    ask, api, upload, lead, site, photo
):
    content = photo(800, 600, place=MARIENPLATZ)
    kept = upload(lead, "Einfahrt.jpg", content, [("sites.site", site["id"])]).json()
    shown = api(lead, "GET", f"/api/files/{kept['id']}").content
    downloaded, sent = _image(shown), _image(content)
    assert dict(downloaded.getexif().get_ifd(0x8825)) == {}
    assert downloaded.getexif().get_ifd(0x8769)[36867] == "2026:11:20 07:45:00"
    # only the metadata was written anew: the pixels are the same
    assert downloaded.tobytes() == sent.tobytes()
    (listed,) = ask(lead, "GET", f"/api/documents?about=sites.site:{site['id']}")
    assert (listed["latitude"], listed["longitude"]) == (48.137, 11.5753333)
    # where no module that declares positions shows the file, nobody is told
    assert "latitude" not in ask(lead, "GET", "/api/documents")[0]


@pytest.mark.parametrize(
    "place", [None, ((0, 0, 0), "N", (0, 0, 0), "E"), ((91, 0, 0), "N", (11, 0, 0), "E")]
)
def test_a_photo_without_a_sensible_place_has_none(ask, upload, lead, site, photo, place):
    upload(lead, "Ohne.jpg", photo(640, 480, place=place), [("sites.site", site["id"])])
    (listed,) = ask(lead, "GET", f"/api/documents?about=sites.site:{site['id']}")
    assert "latitude" not in listed


@pytest.mark.parametrize(
    ("name", "content", "said"),
    [
        ("kaputt.jpg", b"\xff\xd8 keine Bilddaten", "Das Bild lässt sich nicht lesen"),
        ("seite.html", b"<p>hallo</p>", "Diese Art von Datei lässt sich nicht hochladen"),
    ],
)
def test_what_is_no_photo_or_no_allowed_kind_is_refused(upload, lead, name, content, said):
    answer = upload(lead, name, content)
    assert answer.status_code == 422
    assert answer.json()["error"]["message"].startswith(said)


def test_a_download_carries_the_files_name_and_a_zip_tells_same_names_apart(
    api, upload, lead, site, photo
):
    on_site = [("sites.site", site["id"])]
    first = upload(lead, "Grube.jpg", photo(900, 600), on_site).json()
    second = upload(lead, "Grube.jpg", photo(600, 900), on_site).json()
    note = upload(lead, "Notiz zur Grube.txt", b"Tiefe 1,20 m", on_site).json()
    saved = api(lead, "GET", f"/api/files/{note['id']}?download=1")
    assert saved.headers["content-disposition"] == (
        "attachment; filename*=utf-8''Notiz%20zur%20Grube.txt"
    )
    packed = api(lead, "GET", f"/api/files/zip?ids={first['id']},{second['id']},{note['id']}"
                 "&name=Fotos Ringstraße")  # fmt: skip
    assert packed.status_code == 200, packed.text
    assert "Fotos%20Ringstra%C3%9Fe.zip" in packed.headers["content-disposition"]
    names = zipfile.ZipFile(io.BytesIO(packed.content)).namelist()
    assert names == ["Grube.jpg", "Grube (2).jpg", "Notiz zur Grube.txt"]


def test_a_photo_field_takes_photos_only_and_a_board_card_shows_it(
    ask, api, upload, lead, site, photo
):
    picture = upload(lead, "Titel.png", photo(300, 200, kind="PNG")).json()
    text = upload(lead, "Titel.txt", b"kein Bild").json()
    refused = api(lead, "PATCH", f"/api/data/sites/site/{site['id']}", json={"cover": text["id"]})
    assert (refused.status_code, refused.json()["error"]["field"]) == (422, "cover")
    changed = ask(
        lead, "PATCH", f"/api/data/sites/site/{site['id']}", json={"cover": picture["id"]}
    )
    assert changed["_refs"]["cover"]["title"] == "Titel.png"
    meta = ask(lead, "GET", "/api/meta")["modules"]["sites"]
    assert meta["entities"]["site"]["fields"]["cover"] == {
        "type": "file", "label": "Titelbild", "images": True
    }  # fmt: skip
    assert meta["screens"]["board"]["card"]["image"] == "cover"
    assert meta["screens"]["site"]["sections"][2] | {"fields": [], "columns": []} == {
        "title": "Fotos", "fields": [], "children": None, "columns": [], "component": None,
        "photos": True, "check": None,
    }  # fmt: skip


def test_someone_who_may_not_see_the_record_gets_neither_the_photo_nor_its_thumbnail(
    api, upload, passes, lead, site, photo
):
    kept = upload(lead, "Grube.jpg", photo(900, 600), [("sites.site", site["id"])]).json()
    stranger = passes.person("Fremd")
    for path in (f"/api/files/{kept['id']}", f"/api/files/{kept['id']}/thumbnail",
                 f"/api/files/zip?ids={kept['id']}"):  # fmt: skip
        assert api(stranger, "GET", path).status_code == 404


# A photo taken before its record exists is kept for its taker alone; put into the record's photo
# field it becomes the record's, seen by whoever sees the record.
def test_a_photo_kept_for_one_person_becomes_the_records_in_its_field(
    api, ask, lead, fitter, photo
):
    form = {"audience": json.dumps("me")}
    alone = api(
        lead, "POST", "/api/files", files={"file": ("Vorher.jpg", photo(640, 480))}, data=form
    )
    assert alone.status_code == 201, alone.text
    taken = alone.json()["id"]
    assert api(fitter, "GET", f"/api/files/{taken}").status_code == 404
    made = ask(
        lead, "POST", "/api/data/sites/site", json={"name": "Neu", "number": "B-9", "cover": taken}
    )
    assert made["_refs"]["cover"]["title"] == "Vorher.jpg"
    assert api(fitter, "GET", f"/api/files/{taken}/thumbnail").status_code == 200
