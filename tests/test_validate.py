from __future__ import annotations

import shutil

import pytest
from foundation_support import FIXTURES, REMOVE, changed

from module_platform.manifest.models import Capability, CapabilityEntity, FieldSpec
from module_platform.manifest.validate import Problem, validate

SELF_REFERENCE = {"type": "ref", "to": "offer"}
ARCHIVED = [("customers", "events.emits", ["customer.archived"])]
# a document's Word template and the action that prints it
LETTER = {"type": "file", "label": "Vorlage Angebot (Word)"}
PRINT_OFFER = {"label": "Als PDF", "entity": "offer", "handler": "actions.send_offer"}


def test_the_fixture_modules_are_sound(fixture_manifests, fixture_capabilities):
    assert validate(fixture_manifests, fixture_capabilities, code_root=FIXTURES) == []


@pytest.mark.parametrize(
    ("changes", "where", "expected"),
    [
        (
            [("offers", "entities.offer.fields.customer.to", "customers.client")],
            "entities.offer.fields.customer",
            "`customers.client` is not an entity of any module here; the entities are: "
            "`customers.customer`",
        ),
        (
            [("offers", "entities.offer.fields.customer.to", "customers.contact")],
            "entities.offer.fields.customer",
            "It points at `customers.contact` of another module without using it; `customers` "
            "has the entity `contact` but does not promise it to other modules: the plan must "
            "widen its promise (list it under `promises.entities` in "
            "modules/customers/module.yaml), then list `contact: []` under "
            "`uses.customers.entities` in this module's module.yaml.",
        ),
        (
            [("offers", "uses", {})],
            "entities.offer.fields.customer",
            "It points at `customers.customer` of another module without using it; list "
            "`customer: []` under `uses.customers.entities` in this module's module.yaml.",
        ),
        (
            [("offers", "uses", {})],
            "events.listens[0]",
            "It listens to `customers.customer.updated` of another module without using it; list "
            "`customer.updated` under `uses.customers.events`",
        ),
        (
            [("offers", "uses.customers.entities.customer", ["email", "cared_by"])],
            "uses.customers.entities.customer",
            "`customers.customer.cared_by` is not promised to other modules; `customers` has the "
            "field `cared_by` on `customer` but does not promise it to other modules: the plan "
            "must widen its promise (list it under `promises.entities.customer` in "
            "modules/customers/module.yaml), then list `cared_by` under "
            "`uses.customers.entities.customer` in this module's module.yaml.",
        ),
        (
            [
                ("customers", "promises.entities.customer", ["name", "phone"]),
                ("customers", "promises.sensitive", {"customer": ["phone"]}),
                ("customers", "provides", []),
                ("offers", "requires", []),
            ],
            "uses.customers.entities.customer",
            "list it under `promises.entities.customer` and under `promises.sensitive.customer` "
            "(it is marked `sensitivity: personal`, so an admin approves that change)",
        ),
        (
            [("offers", "uses.customers.entities.customer", ["email", "fax"])],
            "uses.customers.entities.customer",
            "`customers.customer` has no field `fax`; it has: `name`, `email`,",
        ),
        (
            [("offers", "uses.offers", {"events": ["offer.sent"]})],
            "uses.offers",
            "`offers` is this module; `uses` names other modules: `customers`.",
        ),
        (
            [("offers", "uses.crm", {})],
            "uses.crm",
            "`crm` is not here; `uses` names other modules: `customers`.",
        ),
        (
            [("customers", "promises.entities.customer", ["name", "email", "phone", "fax"])],
            "promises.entities.customer",
            "`customers.customer` has no field `fax`",
        ),
        (
            [("customers", "promises.actions", ["create_customer", "merge"])],
            "promises.actions",
            "`customers` has no action `merge`; its actions are: `create_customer`.",
        ),
        (
            [("customers", "promises.events", ["customer.created", "customer.merged"])],
            "promises.events",
            "`customers` announces no `customer.merged`; for `customer` it has: "
            "`customer.created`, `customer.updated`, `customer.deleted`.",
        ),
        (
            [("customers", "promises.sensitive", {"customer": ["email"]})],
            "promises.entities.customer",
            "`customer.phone` is marked `sensitivity: personal`; promise it only on purpose, by "
            "naming it under `promises.sensitive.customer` as well (an admin approves that "
            "change), or leave it out.",
        ),
        (
            [("customers", "promises.sensitive", {"customer": ["email", "phone", "city"]})],
            "promises.sensitive.customer",
            "`customer.city` is listed as sensitive, but it is not both promised under "
            "`promises.entities.customer` and marked `sensitivity`; remove it.",
        ),
        (
            [("offers", "entities.offer_line.parent", "order")],
            "entities.offer_line.parent",
            "`order` is not an entity of this module; it has: `offer`, `offer_line`.",
        ),
        (
            [
                ("offers", "entities.offer.parent", "offer_line"),
                ("offers", "entities.offer.fields.total", REMOVE),
                ("offers", "rights.positions", {}),
            ],
            "entities.offer.parent",
            "`offer` is its own ancestor",
        ),
        (
            [("offers", "entities.offer.fields.owner", {"type": "person"})],
            "entities.offer.fields.owner",
            "`owner` cannot be a field's name",
        ),
        (
            [("offers", "entities.offer_line.fields.offer", {"type": "text"})],
            "entities.offer_line.fields.offer",
            "`offer` cannot be a field's name",
        ),
        (
            [("offers", "entities.offer.fields.now", {"type": "text"})],
            "entities.offer.fields.now",
            "`now` cannot be a field's name",
        ),
        (
            [("offers", "entities.offer.title", "{nummer} {status}")],
            "entities.offer.title",
            "The title uses `{nummer}`, but `offer` has no field `nummer`; it has: `number`,",
        ),
        (
            [("offers", "entities.offer.fields.status.default", "open")],
            "entities.offer.fields.status.default",
            "The default `open` does not fit; it must be one of its options (`draft`, `sent`, "
            "`accepted`, `declined`).",
        ),
        (
            [("offers", "entities.offer_line.fields.quantity.default", "viel")],
            "entities.offer_line.fields.quantity.default",
            "The default `viel` does not fit; it must be a number.",
        ),
        (
            [("offers", "entities.offer.fields.valid_until.default", "morgen")],
            "entities.offer.fields.valid_until.default",
            "it must be a date written `2026-01-31`, or `today`.",
        ),
        (
            [("offers", "entities.offer.fields.notes.default", 5)],
            "entities.offer.fields.notes.default",
            "it must be a text in quotes.",
        ),
        (
            [("offers", "entities.offer.fields.customer.default", "x")],
            "entities.offer.fields.customer.default",
            "it must be left out: a reference has no fixed value.",
        ),
        (
            [("offers", "entities.offer.fields.number.auto", "AN-{jahr}")],
            "entities.offer.fields.number.auto",
            "`AN-{jahr}` cannot number records; write a pattern with `{seq}`",
        ),
        (
            [("offers", "entities.offer_line.fields.amount.formula", "quantity * preis")],
            "entities.offer_line.fields.amount.formula",
            "`preis` is not a field of `offer_line`; it has: `description`, `quantity`, "
            "`unit_price`, `amount`, `offer`,",
        ),
        (
            [("offers", "entities.offer_line.fields.amount.formula", "quantity > 1")],
            "entities.offer_line.fields.amount.formula",
            "The formula cannot be used: A formula may only use numbers",
        ),
        (
            [("offers", "entities.offer_line.fields.amount.formula", "quantity *")],
            "entities.offer_line.fields.amount.formula",
            "The formula cannot be used: A value is expected, but the expression ends",
        ),
        (
            [("offers", "entities.offer_line.fields.amount.formula", "description * 2")],
            "entities.offer_line.fields.amount.formula",
            "The formula uses `description`, which is not a number or date; a formula may only "
            "use number fields and rollups of the same record, and date fields in "
            "`days(start, end)` or `workdays(start, end)`.",
        ),
        (
            [
                (
                    "offers",
                    "entities.offer.fields.open_days",
                    {"type": "int", "formula": "workdays(sent_at, valid_until)"},
                )
            ],
            "entities.offer.fields.open_days.formula",
            "The formula uses `sent_at`, which is not a number or date",
        ),
        (
            [
                (
                    "offers",
                    "entities.offer.fields.open_days",
                    {"type": "int", "formula": "days(valid_until, valid_until) + valid_until"},
                )
            ],
            "entities.offer.fields.open_days.formula",
            "The formula cannot be used: `+` needs a number but gets a date.",
        ),
        (
            [
                (
                    "offers",
                    "entities.offer.fields.open_days",
                    {"type": "int", "formula": "coalesce(valid_until, valid_until)"},
                )
            ],
            "entities.offer.fields.open_days.formula",
            "The formula answers a date, but it must answer a number",
        ),
        (
            [
                (
                    "offers",
                    "entities.offer_line.fields.net",
                    {"type": "money", "formula": "amount * 2"},
                )
            ],
            "entities.offer_line.fields.net.formula",
            "The formula uses `amount`, which is itself a formula",
        ),
        (
            [("offers", "entities.offer.fields.total.rollup.entity", "offer")],
            "entities.offer.fields.total.rollup.entity",
            "`offer` is not an entity with `parent: offer`. The children of `offer` are: "
            "`offer_line`.",
        ),
        (
            [("offers", "entities.offer.fields.total.rollup.field", "description")],
            "entities.offer.fields.total.rollup.field",
            "`sum` needs a number field of `offer_line` as `field`; its number fields are: "
            "`quantity`, `unit_price`, `amount`.",
        ),
        (
            [("offers", "entities.offer.fields.total.rollup.field", None)],
            "entities.offer.fields.total.rollup.field",
            "`sum` needs a number field",
        ),
        (
            [("offers", "actions.send_offer.entity", "angebot")],
            "actions.send_offer.entity",
            "`angebot` is not an entity of this module",
        ),
        (
            [("offers", "actions.send_offer.set", {"sent": True})],
            "actions.send_offer.set",
            "`sent` is not a field of `offer`",
        ),
        (
            [("offers", "actions.send_offer.set", {"total": 5})],
            "actions.send_offer.set",
            "`set` gives `total` the value `5`; it must be left out: the field is computed.",
        ),
        (
            [("offers", "actions.send_offer.set", {"status": "done"})],
            "actions.send_offer.set",
            "`set` gives `status` the value `done`; it must be one of its options",
        ),
        (
            [("offers", "actions.send_offer.set", {"sent_at": "gleich"})],
            "actions.send_offer.set",
            "it must be a point in time written `2026-01-31T12:00:00+01:00`, or `now`, or an "
            "expression over the record's fields that answers one: `gleich` is not a field",
        ),
        (
            [("offers", "actions.send_offer.set", {"margin": "status"})],
            "actions.send_offer.set",
            "`set` gives `margin` the value `status`, which answers a text; `margin` holds a "
            "number.",
        ),
        (
            [("offers", "actions.send_offer.set", {"status": "coalesce(notes, 'sent')"})],
            "actions.send_offer.set",
            "`status` can take only its options (`draft`, `sent`, `accepted`, `declined`) or a "
            "choice field with no others.",
        ),
        (
            [("offers", "actions.send_offer.set", {"customer": "number"})],
            "actions.send_offer.set",
            "which answers a text; `customer` holds a record or person.",
        ),
        (
            [
                ("offers", "actions.send_offer.set", {"notes": "status", "margin": "margin + 1"}),
                ("offers", "rights.positions", {"Vertrieb": {"offer": {"hidden": ["margin"]}}}),
            ],
            "actions.send_offer.set",
            "which reads `margin`, hidden from some positions; the button would show it to them.",
        ),
        (
            [("offers", "actions.send_offer.when", "status = 'draft'")],
            "actions.send_offer.when",
            "`when` cannot be used: `=` cannot be read at position 8",
        ),
        (
            [("offers", "actions.send_offer.when", "state == 'draft'")],
            "actions.send_offer.when",
            "`when` cannot be used: `state` is not a field of `offer`; it has: `number`,",
        ),
        (
            [("offers", "actions.send_offer.when", "status == 'drafted'")],
            "actions.send_offer.when",
            "`when` compares `status` with `drafted`, which is not one of its options (`draft`, "
            "`sent`, `accepted`, `declined`).",
        ),
        (
            [("offers", "actions.send_offer.when", "status in ['draft', 'open']")],
            "actions.send_offer.when",
            "`when` compares `status` with `open`",
        ),
        (
            [("offers", "actions.send_offer.when", "total")],
            "actions.send_offer.when",
            "`when` must answer yes or no, such as `status == 'draft'`; `total` does not.",
        ),
        (
            [("offers", "actions.send_offer.when", "valid_until < 5")],
            "actions.send_offer.when",
            "`when` cannot be used: `<` compares a date with a number.",
        ),
        (
            [("offers", "actions.send_offer.emits", "offer.lost")],
            "actions.send_offer.emits",
            "The action emits `offer.lost`, which `events.emits` does not list; add it there.",
        ),
        (
            [
                (
                    "offers",
                    "actions.send_offer.params.to",
                    {"type": "ref", "to": "customers.contact"},
                )
            ],
            "actions.send_offer.params.to",
            "It points at `customers.contact` of another module without using it",
        ),
        (
            [("offers", "events.emits", ["offer.sent", "offer.accepted", "offer.created"])],
            "events.emits",
            "`offer.created` is announced automatically for every record; remove it from `emits`.",
        ),
        (
            [("offers", "events.emits", ["offer.sent", "offer.accepted", "order.sent"])],
            "events.emits",
            "`order` is not an entity of this module",
        ),
        (
            [("offers", "events.listens.0.event", "customers.customer.merged")],
            "events.listens[0]",
            "`customers` announces no event `customers.customer.merged`; it announces: "
            "`customers.customer.created|updated|deleted`,",
        ),
        (
            [("offers", "events.listens.0.event", "crm.customer.updated")],
            "events.listens[0]",
            "names the module `crm`, which is not here; the modules are: `customers`, `offers`.",
        ),
        (
            [*ARCHIVED, ("offers", "events.listens.0.event", "customers.customer.archived")],
            "events.listens[0]",
            "It listens to `customers.customer.archived` of another module without using it; "
            "`customers` has the event `customer.archived` but does not promise it",
        ),
        (
            [("offers", "screens.offers.columns", ["number", "kunde"])],
            "screens.offers",
            "`kunde` is not a field of `offer`; it has: `number`, `customer`,",
        ),
        (
            [("offers", "screens.offers.sort", "-nummer")],
            "screens.offers",
            "`nummer` is not a field of `offer`",
        ),
        (
            [("offers", "screens.offers.entity", "order")],
            "screens.offers.entity",
            "`order` is not an entity of this module",
        ),
        (
            [("offers", "screens.offer.sections.1.children", "offer")],
            "screens.offer.sections[1].children",
            "`offer` is not a child of `offer` (an entity with `parent: offer`); its children "
            "are: `offer_line`.",
        ),
        (
            [("offers", "screens.offer.sections.1.columns", ["description", "price"])],
            "screens.offer.sections[1]",
            "`price` is not a field of `offer_line`",
        ),
        (
            [("offers", "screens.offer.sections.0.fields", ["number", "betrag"])],
            "screens.offer.sections[0]",
            "`betrag` is not a field of `offer`",
        ),
        (
            [("offers", "screens.pipeline.group_by", "valid_until")],
            "screens.pipeline.group_by",
            "A board groups by a choice, yes/no, reference or person field; `valid_until` is "
            "none. Those of `offer` are: `customer`, `status`.",
        ),
        (
            [("offers", "screens.pipeline.card.value", "summe")],
            "screens.pipeline",
            "`summe` is not a field of `offer`",
        ),
        (
            [("offers", "screens.overview.tiles.0.entity", "order")],
            "screens.overview.tiles[0].entity",
            "`order` is not an entity of this module",
        ),
        (
            [("offers", "screens.overview.tiles.1.field", "status")],
            "screens.overview.tiles[1].field",
            "`sum` needs a number field; `status` is none.",
        ),
        (
            [("offers", "screens.overview.tiles.0.where", {"state": "sent"})],
            "screens.overview.tiles[0].where",
            "`state` is not a field of `offer`",
        ),
        (
            [("offers", "screens.my_offers.where", {"besitzer": "me"})],
            "screens.my_offers.where",
            "`besitzer` is not a field of `offer`",
        ),
        (
            [("offers", "screens.my_offers.where", {"status": "open"})],
            "screens.my_offers.where",
            "`status` is compared with `open`; it must be one of its options (`draft`, `sent`,",
        ),
        (
            [("offers", "screens.my_offers.where", {"status": {"in": ["draft", "open"]}})],
            "screens.my_offers.where",
            "`status` is compared with `open`; it must be one of its options",
        ),
        (
            [("offers", "screens.my_offers.where", {"owner": "today"})],
            "screens.my_offers.where",
            "`owner` is compared with `today`; it must be `me`.",
        ),
        (
            [("offers", "screens.my_offers.where", {"valid_until": {"lt": "now"}})],
            "screens.my_offers.where",
            "`valid_until` is compared with `now`; it must be a date written `2026-01-31`, or "
            "`today`, `week_start`, `month_start`, `year_start`.",
        ),
        (
            [("offers", "screens.my_offers.where", {"sent_at": {"gte": "gestern"}})],
            "screens.my_offers.where",
            "it must be a point in time written `2026-01-31T12:00:00+01:00`, or `today`, "
            "`week_start`, `month_start`, `year_start`, `now`.",
        ),
        (
            [("offers", "screens.my_offers.where", {"total": {"contains": "5"}})],
            "screens.my_offers.where",
            "`contains` cannot compare `total`, a money field; it takes: `eq`, `ne`, `in`, "
            "`not_in`, `null`, `lt`, `lte`, `gt`, `gte`.",
        ),
        (
            [("offers", "screens.my_offers.where", {"status": {"lt": "sent"}})],
            "screens.my_offers.where",
            "`lt` cannot compare `status`, a choice field; it takes: `eq`, `ne`, `in`, `not_in`, "
            "`null`.",
        ),
        (
            [("offers", "screens.my_offers.where", {"customer": "0197a000"})],
            "screens.my_offers.where",
            "`customer` is compared with `0197a000`; it must be left out: a reference has no "
            "fixed value.",
        ),
        (
            [("offers", "screens.overview.tiles.1.where", {"total": {"gte": "viel"}})],
            "screens.overview.tiles[1].where",
            "`total` is compared with `viel`; it must be a number.",
        ),
        (
            [("offers", "screens.overview.lists.0.where", {"status": {"in": ["won"]}})],
            "screens.overview.lists[0].where",
            "`status` is compared with `won`",
        ),
        (
            [("offers", "schedules.0.action", "tidy")],
            "schedules[0]",
            "`tidy` is not an action of this module; its actions are: `send_offer`, "
            "`expire_offers`.",
        ),
        (
            [("offers", "schedules.0.action", "send_offer")],
            "schedules[0]",
            "`send_offer` works on one `offer`; a schedule runs an action without `entity`, "
            "whose handler finds the records itself.",
        ),
        (
            [
                (
                    "offers",
                    "actions.expire_offers.params",
                    {"days": {"type": "int", "required": True}},
                )
            ],
            "schedules[0]",
            "On a schedule nobody fills in `days` of `expire_offers`; give the parameter a "
            "default or make it optional.",
        ),
        (
            [("offers", "screens.overview.actions", ["expire_offers", "send_offer"])],
            "screens.overview.actions[1]",
            "A dashboard's button starts an action of the whole module (no `entity`, not "
            "`internal`); `send_offer` is none. Those of this module are: `expire_offers`.",
        ),
        (
            [
                ("offers", "actions.expire_offers.internal", True),
                ("offers", "screens.overview.actions", ["expire_offers"]),
            ],
            "screens.overview.actions[0]",
            "`expire_offers` is none. Those of this module are: nothing.",
        ),
        (
            [("offers", "screens.overview.create", ["offer", "angebot"])],
            "screens.overview.create[1]",
            "`angebot` is not an entity of this module; it has: `offer`, `offer_line`.",
        ),
        (
            [("offers", "entities.offer.locked_when", "status = 'sent'")],
            "entities.offer.locked_when",
            "`locked_when` cannot be used: `=` cannot be read at position 8",
        ),
        (
            [("offers", "entities.offer.locked_when", "state != 'draft'")],
            "entities.offer.locked_when",
            "`locked_when` cannot be used: `state` is not a field of `offer`",
        ),
        (
            [("offers", "entities.offer.locked_when", "status != 'open'")],
            "entities.offer.locked_when",
            "`locked_when` compares `status` with `open`, which is not one of its options",
        ),
        (
            [("offers", "entities.offer.locked_when", "total")],
            "entities.offer.locked_when",
            "`locked_when` must answer yes or no",
        ),
        (
            [("offers", "settings.validity_days.default", "lange")],
            "settings.validity_days.default",
            "The default `lange` does not fit; it must be a whole number.",
        ),
        (
            [("offers", "settings.due", {"type": "date", "label": "Fällig", "default": "today"})],
            "settings.due.default",
            "The default `today` does not fit; it must be a date written `2026-01-31`.",
        ),
        (
            [("offers", "settings.letter", {**LETTER, "texts": ["validity_days"]})],
            "settings.letter.texts",
            "`validity_days` must be a text setting of this module; they are: nothing.",
        ),
        (
            [("offers", "settings.letter", {**LETTER, "print": "send_offer"})],
            "settings.letter.print",
            "`send_offer` must be an action of this module on a record that people run, asks for "
            "nothing and gives back the document as a file.",
        ),
        (
            [
                ("offers", "actions.print_offer", PRINT_OFFER),
                (
                    "offers",
                    "settings.letter",
                    {**LETTER, "print": "print_offer", "example": {"art": 1}},
                ),
            ],
            "settings.letter.example",
            "`art` is no field of the action's record.",
        ),
        (
            [("customers", "entities.customer.fields.cared_by.default", "ich")],
            "entities.customer.fields.cared_by.default",
            "The default `ich` does not fit; it must be `me`.",
        ),
        (
            [("offers", "screens.overview.lists.0.columns", ["number", "kunde"])],
            "screens.overview.lists[0]",
            "`kunde` is not a field of `offer`",
        ),
        (
            [("offers", "navigation.items.0.screen", "start")],
            "navigation.items[0]",
            "`start` is not a screen of this module; its screens are: `offers`, `my_offers`, "
            "`offer`, `pipeline`, `overview`.",
        ),
        (
            [("offers", "rights.positions.Vertrieb", {"offer_line": {"read": "all"}})],
            "rights.positions.Vertrieb.offer_line",
            "`offer_line` follows its parent `offer`; set the rule on `offer` and remove this one.",
        ),
        (
            [("offers", "rights.positions.Vertrieb", {"order": {"read": "all"}})],
            "rights.positions.Vertrieb.order",
            "`order` is not an entity of this module",
        ),
        (
            [("offers", "rights.positions.Vertrieb.offer.read", "follows:kunde")],
            "rights.positions.Vertrieb.offer",
            "`follows:kunde` must name a ref field of `offer`; its ref fields are: `customer`.",
        ),
        (
            [
                ("offers", "entities.offer.fields.replaces", SELF_REFERENCE),
                ("offers", "rights.positions.Vertrieb.offer.write", "follows:replaces"),
            ],
            "rights.positions.Vertrieb.offer",
            "`follows:replaces` cannot be used: the reference `replaces` leads back to `offer` "
            "in a circle.",
        ),
        (
            [("offers", "rights.positions.Vertrieb.offer.hidden", ["marge"])],
            "rights.positions.Vertrieb.offer.hidden",
            "`marge` is not a field of `offer`",
        ),
        (
            [("offers", "rights.default.read", "follows:customer")],
            "rights.default",
            "The default applies to every entity, so it cannot name a field",
        ),
        (
            [("customers", "rights.default.write", "named:cared_by")],
            "rights.default",
            "The default applies to every entity, so it cannot name a field",
        ),
        (
            [("customers", "rights.positions.Vertrieb.customer.read", "named:city")],
            "rights.positions.Vertrieb.customer",
            "`named:city` must name a person field of `customer`; its person fields are: "
            "`cared_by`.",
        ),
        (
            [("customers", "entities.customer.fields.zip", REMOVE)],
            "provides",
            "`customers.v1` asks the module to promise the field `customer.zip` as `text`, but "
            "its `promises` hold nothing there; promise it as the contract says.",
        ),
        (
            [("customers", "entities.customer.fields.phone.type", "text")],
            "provides",
            "`customers.v1` asks the module to promise the field `customer.phone` as `phone`, but "
            "its `promises` hold `text` there",
        ),
        (
            [("customers", "actions.create_customer.params.email", REMOVE)],
            "provides",
            "promise the parameter `email` of the action `create_customer` as `email`, but its "
            "`promises` hold nothing there",
        ),
        (
            [("customers", "actions", {})],
            "provides",
            "`customers.v1` asks the module to promise the action `create_customer`",
        ),
        (
            [
                ("offers", "events.emits", ["offer.sent"]),
                ("offers", "actions.send_offer.emits", "offer.sent"),
            ],
            "provides",
            "`offers.v1` asks the module to promise the event `offer.accepted`",
        ),
        (
            [("offers", "provides", ["offers.v2"])],
            "provides",
            "`offers.v2` has no contract; add `capabilities/offers.v2.yaml` or remove it from "
            "`provides`.",
        ),
        (
            [("offers", "provides", ["offers.v1", "customers.v1"])],
            "provides",
            "`customers.v1` is the contract of the module `customers`; this module cannot "
            "provide it.",
        ),
        (
            [("offers", "requires", ["customers.v1", "billing.v1"])],
            "requires",
            "`billing.v1` has no contract in `capabilities/`; the contracts are: `customers.v1`, "
            "`offers.v1`.",
        ),
        (
            [("offers", "requires", ["customers.v1", "offers.v1"])],
            "requires",
            "`offers.v1` is this module's own capability; remove it.",
        ),
        (
            [("customers", "provides", [])],
            "requires",
            "`customers.v1` is required, but the module `customers` that provides it is not "
            "here; add that module.",
        ),
        (
            [("customers", "requires", ["offers.v1"])],
            "requires",
            "The modules rely on each other in a circle (customers → offers → customers)",
        ),
    ],
)
def test_a_mistake_between_the_parts_is_named(
    fixture_manifests, fixture_capabilities, changes, where, expected
):
    problems = validate(changed(fixture_manifests, changes), fixture_capabilities)
    assert any(p.where == where and expected in p.message for p in problems), problems
    assert all(isinstance(p, Problem) and p.message.endswith(".") for p in problems)


@pytest.mark.parametrize(
    "changes",
    [
        [("offers", "actions.send_offer.set", {"margin": "round(margin * 1.1, 1)"})],
        [("offers", "actions.send_offer.set", {"status": "coalesce(status, 'sent')"})],
        [("offers", "actions.send_offer.set", {"valid_until": "valid_until", "notes": "status"})],
        [("offers", "screens.pipeline.group_by", "customer")],
        [("offers", "screens.overview.actions", ["expire_offers"])],
        [("offers", "screens.overview.create", ["offer"])],
        [
            (
                "offers",
                "entities.offer.fields.open_days",
                {"type": "int", "formula": "workdays(valid_until, valid_until) * 8"},
            )
        ],
    ],
)
def test_expressions_boards_by_a_reference_and_dashboard_buttons_pass(
    fixture_manifests, fixture_capabilities, changes
):
    assert validate(changed(fixture_manifests, changes), fixture_capabilities) == []


def test_a_capability_has_one_provider(fixture_manifests, fixture_capabilities):
    contract = fixture_capabilities["customers.v1"].model_copy(update={"module": "offers"})
    capabilities: dict[str, Capability] = {**fixture_capabilities, "customers.v1": contract}
    manifests = changed(fixture_manifests, [("offers", "provides", ["offers.v1", "customers.v1"])])
    problems = validate(manifests, capabilities)
    assert (
        Problem(
            "offers",
            "provides",
            "`customers.v1` is already provided by `customers`; only one module may provide a "
            "capability.",
        )
        in problems
    )


@pytest.mark.parametrize(
    ("file", "old", "new", "where", "expected"),
    [
        (
            "offers/actions.py",
            "def send_offer(",
            "def send(",
            "actions.send_offer.handler",
            "`actions.send_offer` needs a function `send_offer` in `actions.py`, decorated with "
            '`@action("send_offer")`; it is missing.',
        ),
        (
            "offers/actions.py",
            '@action("send_offer")',
            '@action("send")',
            "actions.send_offer.handler",
            "The function `send_offer` in `actions.py` must be decorated with "
            '`@action("send_offer")`.',
        ),
        (
            "offers/handlers.py",
            '@on("customers.customer.updated")',
            "",
            "events.listens[0].handler",
            "The function `on_customer_updated` in `handlers.py` must be decorated with "
            '`@on("customers.customer.updated")`.',
        ),
        (
            "offers/handlers.py",
            "def on_customer_updated",
            "def on customer",
            "handlers.py",
            "Line 5 is not valid Python",
        ),
        (
            "offers/actions.py",
            'ctx.records("customers.customer")',
            'ctx.records("customers.contact")',
            "actions.py",
            "Line 6 reads `customers.contact` of another module without using it; `customers` "
            "has the entity `contact` but does not promise it",
        ),
        (
            "offers/actions.py",
            "    return",
            '    ctx.call("customers.merge", record["customer"])\n    return',
            "actions.py",
            "Line 13 calls `customers.merge` of another module without using it; `customers` "
            "has no action `merge`; its actions are: `create_customer`.",
        ),
        (
            "offers/actions.py",
            "    return",
            '    ctx.web.search("Ausschreibung")\n    return',
            "actions.py",
            "Line 13 uses `ctx.web`; declare `web: {purpose: <why, in German>}`.",
        ),
        (
            "offers/actions.py",
            "    return",
            '    ctx.connector("datev").read("X")\n    return',
            "actions.py",
            "Line 13 uses the connector `datev`, which `connectors` does not declare; it "
            "declares: `lexware`.",
        ),
        (
            "offers/actions.py",
            "    return",
            "    ctx.job.progress(1, 2)\n    return",
            "actions.py",
            "Line 13 uses `ctx.job`, which only the handler of an action declared `long: true` has",
        ),
    ],
)
def test_the_code_is_checked_without_running_it(
    tmp_path, fixture_manifests, fixture_capabilities, file, old, new, where, expected
):
    shutil.copytree(FIXTURES / "modules", tmp_path / "modules")
    path = tmp_path / "modules" / file
    assert old in path.read_text()
    path.write_text(path.read_text().replace(old, new))
    problems = validate(fixture_manifests, fixture_capabilities, code_root=tmp_path)
    assert [p for p in problems if p.where == where and expected in p.message], problems


@pytest.mark.parametrize(
    ("default", "refused"),
    [
        (None, False),
        ("templates/brief.docx", False),
        ("templates/fehlt.docx", True),
        ("../customers/module.yaml", True),
        ("templates", True),
        (3, True),
    ],
)
def test_a_file_setting_s_default_is_a_file_of_the_module(
    tmp_path, fixture_manifests, fixture_capabilities, default, refused
):
    shutil.copytree(FIXTURES / "modules", tmp_path / "modules")
    (tmp_path / "modules" / "offers" / "templates").mkdir()
    (tmp_path / "modules" / "offers" / "templates" / "brief.docx").write_bytes(b"PK")
    setting = {"type": "file", "label": "Vorlage Brief (Word)", "default": default}
    manifests = changed(fixture_manifests, [("offers", "settings.letter", setting)])
    problems = validate(manifests, fixture_capabilities, code_root=tmp_path)
    assert [p.message for p in problems if p.where == "settings.letter.default"] == (
        [
            f"`{default}` is no file in the module's folder; a file setting's default names the "
            "file that comes with the module, such as `templates/rechnung.docx`."
        ]
        if refused
        else []
    )


def test_a_missing_code_file_is_named(tmp_path, fixture_manifests, fixture_capabilities):
    shutil.copytree(FIXTURES / "modules", tmp_path / "modules")
    (tmp_path / "modules" / "customers" / "actions.py").unlink()
    problems = validate(fixture_manifests, fixture_capabilities, code_root=tmp_path)
    assert [p.where for p in problems] == ["actions.create_customer.handler"]


def test_ordinary_code_is_left_alone(tmp_path, fixture_manifests, fixture_capabilities):
    shutil.copytree(FIXTURES / "modules", tmp_path / "modules")
    with (tmp_path / "modules" / "customers" / "actions.py").open("a") as file:
        file.write(
            "\nfrom secrets import token_urlsafe\n\n"
            "LIMIT = max(3, 1)\nNAMES = [str(n) for n in range(5)]\nKEY = token_urlsafe(24)\n\n\n"
            "def helper(ctx, records):\n"
            "    name = 'customer'\n"
            "    ctx.records(name).list(limit=LIMIT)\n"
            "    ctx.records('customer').count()\n"
            "    return records.call(3), ctx.call('customers.create_customer', None, {})\n"
        )
    assert validate(fixture_manifests, fixture_capabilities, code_root=tmp_path) == []


def test_a_contract_may_promise_the_link_to_the_parent_and_system_fields(
    fixture_manifests, fixture_capabilities
):
    lines = CapabilityEntity(fields={"offer": "ref", "owner": "person", "amount": "money"})
    wrong = CapabilityEntity(fields={"offer": "text"})
    for shape, expected in ((lines, []), (wrong, ["provides"])):
        contract = fixture_capabilities["offers.v1"]
        entities = {**contract.entities, "offer_line": shape}
        capabilities = {
            **fixture_capabilities,
            "offers.v1": contract.model_copy(update={"entities": entities}),
        }
        assert [p.where for p in validate(fixture_manifests, capabilities)] == expected


@pytest.mark.parametrize("name", ["organization", "platform"])
def test_a_module_cannot_take_a_name_the_platform_keeps(
    fixture_manifests, fixture_capabilities, name
):
    renamed = {"module": name, "provides": ()}
    manifests = {name: fixture_manifests["customers"].model_copy(update=renamed)}
    problems = validate(manifests, fixture_capabilities)
    assert [problem.where for problem in problems] == ["module"]
    assert problems[0].message.startswith(f"`{name}` is a name the platform keeps for itself")


def _start(figure: dict, hint: dict | None = None) -> list[tuple[str, str, object]]:
    return [("offers", "start", {"figure": figure, **({"hint": hint} if hint else {})})]


SENT = {"label": "offen", "entity": "offer", "metric": "count", "where": {"status": "sent"}}


def test_a_sound_start_block_and_icon_pass(fixture_manifests, fixture_capabilities):
    hint = {"label": "abgelaufen", "entity": "offer", "metric": "count", "attention": True,
            "where": {"status": "sent", "valid_until": {"lt": "today"}}}  # fmt: skip
    manifests = changed(fixture_manifests, [*_start(SENT, hint), ("offers", "icon", "file-text")])
    assert validate(manifests, fixture_capabilities) == []


@pytest.mark.parametrize(
    ("changes", "where", "expected"),
    [
        (_start({**SENT, "entity": "offerz"}), "start.figure.entity",
         "`offerz` is not an entity of this module"),
        (_start({**SENT, "where": {"stage": "sent"}}), "start.figure.where",
         "`stage` is not a field of `offer`; it has: `number`"),
        (_start(SENT, {**SENT, "metric": "sum", "field": "valid_until"}), "start.hint.field",
         "`sum` needs a number field; `valid_until` is none."),
        (_start(SENT, {**SENT, "where": {"status": "lost"}}), "start.hint.where",
         "`lost`"),
        (_start({**SENT, "where": {"valid_until": {"contains": "11"}}}), "start.figure.where",
         "`contains` cannot compare `valid_until`, a date field"),
    ],
)  # fmt: skip
def test_a_start_block_is_checked_like_a_tile(
    fixture_manifests, fixture_capabilities, changes, where, expected
):
    problems = validate(changed(fixture_manifests, changes), fixture_capabilities)
    assert any(p.where == where and expected in p.message for p in problems), problems


@pytest.mark.parametrize(
    ("entity", "refused"), [("invoices.invoice", False), ("offers.nothing", True)]
)
def test_a_related_entity_of_a_module_the_organization_lacks_is_passed_over(
    fixture_manifests, fixture_capabilities, entity, refused
):
    related = [{"entity": entity, "create": True}]
    manifests = changed(fixture_manifests, [("customers", "screens.customer.related", related)])
    problems = validate(manifests, fixture_capabilities)
    assert any("related" in p.where for p in problems) is refused, problems


def test_a_preview_is_an_internal_action_of_the_same_entity(
    fixture_manifests, fixture_capabilities
):
    manifests = changed(fixture_manifests, [("offers", "actions.send_offer.preview", "send_offer")])
    problems = validate(manifests, fixture_capabilities)
    assert any(p.where == "actions.send_offer.preview" for p in problems), problems


# a preview reads only what its action asks for, as typed so far (the month to bill)
@pytest.mark.parametrize(("reads", "refused"), [("message", False), ("days", True)])
def test_a_preview_reads_only_its_actions_params(
    fixture_manifests, fixture_capabilities, reads, refused
):
    look = {
        "label": "Angebot ansehen",
        "entity": "offer",
        "internal": True,
        "params": {reads: {"type": "longtext" if reads == "message" else "int"}},
        "handler": "actions.send_offer",
    }
    manifests = changed(
        fixture_manifests,
        [
            ("offers", "actions.look_offer", look),
            ("offers", "actions.send_offer.preview", "look_offer"),
        ],
    )
    problems = validate(manifests, fixture_capabilities)
    assert any(p.where == "actions.send_offer.preview" for p in problems) is refused, problems


@pytest.mark.parametrize(
    ("match", "refused"), [({"name": "customer"}, False), ({"nothing": "customer"}, True)]
)
def test_a_reference_matches_a_field_of_its_target(
    fixture_manifests, fixture_capabilities, match, refused
):
    spec = fixture_manifests["offers"].entities["offer"].fields["customer"].model_dump(mode="json")
    manifests = changed(
        fixture_manifests, [("offers", "entities.offer.fields.customer", spec | {"match": match})]
    )
    problems = validate(manifests, fixture_capabilities)
    assert any(p.where.endswith("customer.match") for p in problems) is refused, problems


# what the picker offers is checked like a list's `where`, against the fields of the target this
# module uses
@pytest.mark.parametrize(
    ("where", "refused"),
    [
        ({"email": {"contains": "@"}}, False),
        ({"email": {"null": False}, "created_at": {"gte": "today"}}, False),
        ({"city": "Osnabrück"}, True),
        ({"nothing": 1}, True),
        ({"created_at": {"contains": "2026"}}, True),
    ],
)
def test_a_reference_offers_the_records_of_its_where(
    fixture_manifests, fixture_capabilities, where, refused
):
    spec = fixture_manifests["offers"].entities["offer"].fields["customer"].model_dump(mode="json")
    manifests = changed(
        fixture_manifests, [("offers", "entities.offer.fields.customer", spec | {"where": where})]
    )
    problems = validate(manifests, fixture_capabilities)
    assert any(p.where.endswith("customer.where") for p in problems) is refused, problems


def test_only_a_reference_offers_records_of_a_where():
    with pytest.raises(ValueError, match="`where` is only for ref fields"):
        FieldSpec(type="text", where={"active": True})


# A span names two date fields of its entity that a person fills: the calendar writes both.
@pytest.mark.parametrize(
    ("dates", "refused"),
    [
        (["valid_until", "starts_on"], False),
        (["valid_until", "sent_at"], True),
        (["valid_until", "nothing"], True),
    ],
)
def test_a_span_names_two_date_fields_a_person_fills(
    fixture_manifests, fixture_capabilities, dates, refused
):
    span = {"type": "text", "label": "Zeitraum", "readonly": True, "dates": dates}
    manifests = changed(
        fixture_manifests,
        [
            ("offers", "entities.offer.fields.starts_on", {"type": "date", "label": "Beginn"}),
            ("offers", "entities.offer.fields.span", span),
        ],
    )
    problems = validate(manifests, fixture_capabilities)
    assert any(p.where.endswith("span.dates") for p in problems) is refused, problems


@pytest.mark.parametrize(
    ("spec", "message"),
    [
        ({"type": "text", "dates": ["a", "b"]}, "`dates` is only for a readonly text field"),
        ({"type": "date", "readonly": True, "dates": ["a", "b"]}, "`dates` is only for a readonly"),
        ({"type": "text", "readonly": True, "dates": ["a", "a"]}, "two different date fields"),
    ],
)
def test_a_span_is_a_readonly_text_over_two_days(spec, message):
    with pytest.raises(ValueError, match=message):
        FieldSpec.model_validate(spec)
