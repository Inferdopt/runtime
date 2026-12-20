from __future__ import annotations

from typing import Any

import httpx
import pytest

from module_platform import gateway
from module_platform.rights.proposals import NO_ANSWER, NOT_CONNECTED
from module_platform.settings import load_settings

pytest_plugins = ["admin_support"]

PROPOSALS = "/api/admin/proposals/person"
REASON = "Vertrieb passt: Sie schreibt Angebote und braucht dafür Kunden und Angebote."
FITS = {"positions": ["Vertrieb"], "new_position": None, "reason": REASON}
WAREHOUSE = {
    "name": "Lager",
    "description": "Packt Ware und verschickt sie.",
    "rules": {
        "customers.customer": {"read": "all", "write": "none", "hidden": ["email", "phone"]},
        "offers.offer": {"read": "follows:customer", "write": "none", "hidden": ["margin"]},
        # hiding fields from someone who sees nothing says nothing: it is dropped
        "visits.visit": {"read": "none", "write": "none", "hidden": ["notes"]},
    },
}
NEW = {
    "positions": [],
    "new_position": WAREHOUSE,
    "reason": "Dafür gibt es noch keine Stelle: Im Lager braucht sie Kunden und deren Angebote "
    "zum Nachlesen, aber keine Preise.",
}


def test_a_job_is_matched_to_the_positions_there_are(ask, passes, model, log_titles):
    passes.person("Anna Beispiel", positions=("Vertrieb",))
    model.answers.append(FITS)
    assert ask("POST", PROPOSALS, {"job": " Vertriebsleiterin "}) == FITS
    (request,) = model.requests
    assert str(request.url) == "http://gateway.test/v1/messages"
    assert request.headers["user-agent"] == "inferdopt-rights/1.0"
    assert request.headers["x-api-key"] == "key-for-tests"
    (asked,) = model.asked
    settings = load_settings().rights.proposals
    assert (asked["model"], asked["max_tokens"]) == (settings.model, settings.max_output_tokens)
    assert asked["thinking"] == {"type": "disabled"}
    (turn,) = asked["messages"]
    assert turn["content"].startswith("Job: Vertriebsleiterin\n")
    for told in (
        "- Vertrieb: customers.customer read=all write=all; offers.offer read=team write=own; "
        "visits.visit read=all write=all; everything else none",
        '- offers.offer: "Angebote" with their Positionen. Ein Angebot an einen Kunden mit '
        "Positionen und Summe. Rules: none, own, team, selected, follows:customer, all. "
        "Sensitive fields: margin (Marge, financial).",
    ):
        assert told in turn["content"]
    # the model learns the job and what the organization's modules declare, nothing about people
    assert "Anna" not in str(asked) and "example.test" not in str(asked)
    assert log_titles() == []


def test_a_new_position_is_proposed_when_none_fits(ask, model):
    model.answers.append(NEW)
    proposal = ask("POST", PROPOSALS, {"job": "Lagerist"})
    assert proposal["positions"] == []
    assert proposal["reason"] == NEW["reason"]
    new = proposal["new_position"]
    assert (new["name"], new["description"]) == ("Lager", "Packt Ware und verschickt sie.")
    assert new["rules"] == {
        "customers.customer": {
            "read": "all",
            "write": "none",
            "create": None,
            "delete": None,
            "hidden": ["email", "phone"],
            "text": "sehen: alle · ändern: nichts · verborgen: E-Mail, Telefon",
        },
        "offers.offer": {
            "read": "follows:customer",
            "write": "none",
            "create": None,
            "delete": None,
            "hidden": ["margin"],
            "text": "sehen: Angebote von Kunden, die man sehen darf · ändern: nichts · "
            "verborgen: Marge",
        },
        "visits.visit": {
            "read": "none",
            "write": "none",
            "create": None,
            "delete": None,
            "hidden": [],
            "text": "sehen: nichts · ändern: nichts",
        },
    }
    assert "Lager" not in {position["name"] for position in ask("GET", "/api/admin/positions")}

    # the admin takes it as it is: what came back goes to the positions route
    created = ask("POST", "/api/admin/positions", new | {"from_proposal": True}, status=201)
    assert created["rules"]["offers.offer"]["read"] == "follows:customer"
    (entry,) = ask("GET", "/api/admin/rights/log")
    assert (entry["title"], entry["proposal"]) == ("Neue Rolle „Lager“", True)


def changed(proposal: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return proposal | changes


def new_with(**rules: Any) -> dict[str, Any]:
    return NEW | {"new_position": WAREHOUSE | {"rules": WAREHOUSE["rules"] | rules}}


UNUSABLE = [
    ("Ich würde Vertrieb nehmen.", "The answer contains no JSON object."),
    ('{"positions": ["Vertrieb"]}', "new_position: Field required"),
    (changed(FITS, positions=["Verkauf"]), "`Verkauf` is not an existing position. There are: "),
    (changed(FITS, positions=[]), "Give either existing `positions` or one `new_position`"),
    (
        changed(NEW, positions=["Vertrieb"]),
        "Give either existing `positions` or one `new_position`",
    ),
    (changed(FITS, reason="Die Rolle Vertrieb hat read auf offers.offer."), "`reason` uses"),
    (changed(FITS, reason="Sie braucht customers.customer."), "`reason` uses technical words"),
    (changed(NEW, new_position=WAREHOUSE | {"name": "vertrieb"}), "exists already"),
    (
        new_with(**{"offers.offer": {"read": "follows:status", "write": "none"}}),
        "rules.offers.offer: „status“ ist bei Angeboten kein Verweis",
    ),
    (
        new_with(**{"offers.offer_line": {"read": "all", "write": "none"}}),
        "rules.offers.offer_line: Positionen haben keine eigenen Rechte",
    ),
    (
        new_with(**{"stock.item": {"read": "all", "write": "none"}}),
        "rules.stock.item: Diese Daten gibt es nicht.",
    ),
    (
        new_with(**{"visits.visit": {"read": "none", "write": "all"}}),
        "rules.visits.visit: Wer Besuche ändern darf",
    ),
]


def test_an_answer_that_cannot_be_used_goes_back_with_the_reason(ask, model):
    for unusable, problem in UNUSABLE:
        model.requests.clear()
        model.answers[:] = [unusable, FITS]
        assert ask("POST", PROPOSALS, {"job": "Vertrieb"}) == FITS, unusable
        first, second = model.asked
        answered, repair = second["messages"][1:]
        assert second["messages"][0] == first["messages"][0]
        assert answered["role"] == "assistant"
        assert repair["role"] == "user" and problem in repair["content"], repair["content"]


@pytest.mark.parametrize(
    ("answers", "connected", "reason", "requests"),
    [
        ([], False, NOT_CONNECTED, 0),
        ([500, 503], True, NO_ANSWER, 2),
        ([401], True, NO_ANSWER, 1),
        ([httpx.ConnectError("refused"), httpx.ReadTimeout("slow")], True, NO_ANSWER, 2),
        (["nichts", "wieder nichts"], True, NO_ANSWER, 2),
    ],
)
def test_without_a_usable_answer_there_is_no_proposal_and_a_plain_reason(
    ask, model, monkeypatch, answers, connected, reason, requests, log_titles
):
    if not connected:
        monkeypatch.delenv(gateway.KEY_VARIABLE)
    model.answers[:] = answers
    before = ask("GET", "/api/admin/positions")
    proposal = ask("POST", PROPOSALS, {"job": "Vertrieb"})
    assert proposal == {"positions": [], "new_position": None, "reason": reason}
    assert len(model.requests) == requests
    assert ask("GET", "/api/admin/positions") == before
    assert log_titles() == []


def test_the_job_is_asked_for_and_cut_to_length(ask, model):
    error = ask("POST", PROPOSALS, {"job": "  "}, status=422)["error"]
    assert error == {"code": "invalid", "message": "Welche Aufgabe hat die Person?", "field": "job"}
    limit = load_settings().rights.proposals.job_characters
    model.answers.append(FITS)
    ask("POST", PROPOSALS, {"job": "x" * (limit + 50)})
    assert f"Job: {'x' * limit}\n" in model.asked[0]["messages"][0]["content"]
    assert model.requests and not model.answers


def test_the_gateway_tries_again_what_may_pass(model):
    call = load_settings().rights.proposals.model_copy(update={"request_retries": 2})
    model.answers[:] = [529, httpx.ConnectError("refused"), "ja"]
    reply = gateway.ask("Du bist kurz.", [{"role": "user", "content": "?"}], call, component="x")
    assert reply == gateway.Reply("ja", 900, 80, call.model)
    model.answers[:] = [400, "nie gefragt"]
    with pytest.raises(gateway.GatewayError, match="400: not now"):
        gateway.ask("Du bist kurz.", [{"role": "user", "content": "?"}], call, component="x")
    assert model.answers == ["nie gefragt"]
