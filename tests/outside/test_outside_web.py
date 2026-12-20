from __future__ import annotations

import psycopg
import pytest

from module_platform.data.errors import ModuleMistake, NotAvailable
from module_platform.runtime.outside import CLOSED
from module_platform.sdk.testing import Org

HITS = [
    {"title": "Pflege der Grünanlagen", "url": "https://vergabe.example/1", "snippet": "…",
     "published": "2026-11-20"},
    {"title": "Spielplatz Nord", "url": "https://vergabe.example/2", "snippet": "…",
     "published": None},
]  # fmt: skip


def _steps(org, kind: str) -> list[dict]:
    with psycopg.connect(org.owner_dsn, autocommit=True) as owner:
        rows = owner.execute(
            "select attrs, status from activity.event where type = %s order by seq", (kind,)
        )
        return [{"attrs": attrs, "status": status} for attrs, status in rows]


def test_a_morning_search_keeps_only_what_is_new(radar: Org, org) -> None:
    found = list(HITS[:1])
    calls = radar.web(search=lambda query, **given: list(found))
    assert radar.system().action("scan")["message"] == "1 neu"
    found.append(HITS[1])
    assert radar.system().action("scan")["message"] == "1 neu"
    titles = [f["title"] for f in radar.admin().records("finding").list(sort="title")]
    assert titles == ["Pflege der Grünanlagen", "Spielplatz Nord"]
    assert calls[0] == {
        "kind": "web.search", "module": "radar", "person": None,
        "query": "Ausschreibung Gartenbau", "news": True, "recency": "week", "limit": None,
    }  # fmt: skip
    assert [step["attrs"]["hits"] for step in _steps(org, "web.searched")] == [1, 2]


def test_the_search_terms_are_an_admins_setting(radar: Org) -> None:
    calls = radar.web(search=lambda query, **given: [])
    radar.settings("radar", terms="Pflanzen Ausschreibung Köln")
    radar.system().action("scan")
    assert calls[-1]["query"] == "Pflanzen Ausschreibung Köln"


def test_public_data_and_pages(radar: Org, sales) -> None:
    calls = radar.web(
        pages={"https://vergabe.example/1": {"title": "Grünpflege", "text": "…",
                                             "links": [{"url": "https://a.example", "text": "A"}]}},
        data={"https://api.open-meteo.com/v1/forecast?latitude=50.9&longitude=6.9":
              {"daily": {"temperature_2m_max": [7.5]}}},
    )  # fmt: skip
    assert sales.action("weather")["result"] == {"daily": {"temperature_2m_max": [7.5]}}
    read = sales.action("read_page", params={"url": "https://vergabe.example/1"})
    assert read["message"] == "Grünpflege: 1 Links"
    refused = sales.action("read_page", params={"url": "https://anders.example/"})
    assert (
        refused["message"]
        == "nicht gelesen: Die Seite https://anders.example/ ließ sich nicht lesen."
    )
    assert [call["kind"] for call in calls] == ["web.json", "web.read", "web.read"]
    assert {call["person"] for call in calls} == {sales.id}


# A product photo from the web becomes a file on the record: the page shows only its own files.
def test_a_picture_from_the_web_is_kept_as_a_file_on_the_record(radar: Org, sales, org) -> None:
    front = "https://images.example/front.jpg"
    calls = radar.web(images={front: Org.photo()})
    finding = sales.records("finding").create({"title": "Haferdrink"})
    assert sales.action("keep_photo", finding["id"], {"url": front})["message"] == "Foto.jpeg"
    assert [(kept["name"], kept["mime"]) for kept in sales.files(finding)] == [
        ("Foto.jpeg", "image/jpeg")
    ]
    gone = sales.action("keep_photo", finding["id"], {"url": "https://images.example/x.jpg"})
    assert gone["message"] == (
        "kein Foto: Die Seite https://images.example/x.jpg ließ sich nicht lesen."
    )
    assert [call["kind"] for call in calls] == ["web.image", "web.image"]
    assert [step["attrs"] for step in _steps(org, "web.image")] == [
        {"url": front, "mime": "image/jpeg"},
        {"refused": "Die Seite https://images.example/x.jpg ließ sich nicht lesen."},
    ]


def test_a_module_that_does_not_declare_the_web_cannot_reach_it(radar: Org, sales) -> None:
    radar.web(search=lambda query, **given: HITS)
    with pytest.raises(ModuleMistake, match=r"add `web: \{purpose"):
        sales.action("quiet.look")


def test_one_step_makes_a_bounded_number_of_calls(radar: Org, sales) -> None:
    radar.web(search=lambda query, **given: [])
    with pytest.raises(ModuleMistake, match="more than 8 different questions"):
        sales.action("scan_more")


def test_without_core_nothing_leaves(radar: Org, sales) -> None:
    with pytest.raises(NotAvailable, match=CLOSED["web.search"]):
        sales.action("scan")


# `ctx.ai.research`: the model chooses its own searches and pages, through the same door as
# ctx.web, and answers in the asked shape; every turn and every call is in the activity log.
def test_the_model_searches_and_reads_on_its_own_before_it_answers(radar: Org, org) -> None:
    turns = iter(
        [
            {"search": "Ausschreibung Grünpflege Köln 2026"},
            {"read": "https://vergabe.example/1"},
            {"read": "https://vergabe.example/2"},
            {"answer": {"title": "Pflege der Grünanlagen", "url": "https://vergabe.example/1",
                        "deadline": "2026-12-15"}},
        ]
    )  # fmt: skip
    asked = radar.model(lambda task, data: next(turns))
    calls = radar.web(
        search=lambda query, **given: list(HITS),
        pages={"https://vergabe.example/1": {"title": "Grünpflege", "text": "Frist 15.12.2026"}},
    )
    done = radar.system().action("research", params={"searches": 2})
    assert done["message"] == "Gefunden: Pflege der Grünanlagen bis 15.12.2026"
    assert [call["kind"] for call in calls] == ["web.search", "web.read"]
    # the second page was more than the question allows: the model was told so, not served
    assert "not possible now" in asked[3]["task"]
    assert "Frist 15.12.2026" in asked[2]["task"]
    logged = _steps(org, "ai.asked")
    assert [step["attrs"]["research_turn"] for step in logged] == [0, 1, 2, 3]
    assert [step["attrs"]["q"] for step in _steps(org, "web.searched")] == [
        "Ausschreibung Grünpflege Köln 2026"
    ]


def test_research_stays_within_the_platforms_ceilings_and_needs_web(radar: Org) -> None:
    radar.model({"answer": {"title": "X", "url": "https://x.example", "deadline": None}})
    with pytest.raises(ModuleMistake, match="`searches` is a whole number from 0 to 5"):
        radar.system().action("research", params={"searches": 9})
