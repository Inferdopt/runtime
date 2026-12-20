import { describe, expect, it } from "vitest";
import type { DataRecord, Entity, Field, Meta, Module, RecordScreen, RelatedGroup } from "../api";
import { boardColumns, boardKey, columnWeights, defaultValues, entityAt, fieldMove, fitLines, formFields, holdsFor, type LineColumn, moduleStart, moduleSubpages, nameField, needsDialog, pageCount, readsNothing, recordActions, recordLayout, relatedGroups, rowsThatFit, sectionNeed, toneOf } from "./screens";

const ME = { id: "0197c3a4-0000-7000-8000-000000000001", name: "Marta Kessler" };

const offers: Module = {
  title: "Angebote", description: "", version: "1.0.0", state: "ok",
  entities: {
    offer: {
      label: { one: "Angebot", many: "Angebote" }, parent: null, list_screen: "offers", record_screen: "offer", can: { read: true, create: true },
      fields: {
        number: { type: "text", label: "Nummer", required: true, readonly: true },
        customer: { type: "ref", to: "customers.customer", required: true },
        status: { type: "choice", default: "draft", options: [{ value: "draft", label: "Entwurf" }, { value: "sent", label: "Gesendet" }, { value: "accepted", label: "Angenommen" }, { value: "declined", label: "Abgelehnt" }] },
        total: { type: "money", readonly: true },
        owner_note: { type: "text", required: true },
        notes: { type: "longtext" },
      },
    },
    offer_line: { label: { one: "Position", many: "Positionen" }, parent: "offer", can: { read: true, create: true }, fields: { offer: { type: "ref", to: "offer", required: true }, description: { type: "text", required: true }, quantity: { type: "decimal", default: 1 } } },
  },
  actions: {
    send_offer: { label: "Angebot senden", entity: "offer", confirm: "Wird gesendet.", params: { message: { type: "longtext" } }, set: { status: "sent" } },
    accept_offer: { label: "Als angenommen markieren", entity: "offer", params: {}, set: { status: "accepted" } },
    export_all: { label: "Alle exportieren", entity: null, params: {}, set: {} },
  },
  screens: {
    overview: { kind: "dashboard", title: "Übersicht", tiles: [], lists: [] },
    offers: { kind: "list", entity: "offer", title: "Angebote", columns: ["number"], search: [], filters: [], sort: "-created_at" },
    offer: { kind: "record", entity: "offer", title: "Angebot", sections: [{ title: "Angebot", fields: ["number", "customer", "status", "total"] }, { title: "Positionen", children: "offer_line", columns: ["description"] }, { title: "Notizen", fields: ["notes"] }] },
    pipeline: { kind: "board", entity: "offer", title: "Pipeline", group_by: "status", card: { title: "number" } },
  },
};

const customers: Module = {
  title: "Kunden", description: "", version: "1.0.0", state: "ok",
  entities: { customer: { label: { one: "Kunde", many: "Kunden" }, parent: null, list_screen: "customers", record_screen: "customer", can: { read: true, create: true }, fields: { number: { type: "text", readonly: true }, name: { type: "text", required: true }, city: { type: "text" } } } },
  actions: {},
  screens: { customer: { kind: "record", entity: "customer", title: "Kunde", sections: [{ title: "Kunde", fields: ["name"] }] }, customers: { kind: "list", entity: "customer", title: "Kunden", columns: ["name"], search: [], filters: [], sort: "name" } },
};

const meta: Meta = {
  organization: { slug: "sandbox", name: "Sandbox GmbH" },
  me: { id: "p1", name: "Eric", email: "eric@sandbox.example", admin: true, positions: [], view_as: null },
  slot: { name: "a", role: "live", package: "x" },
  navigation: [{ group: "Vertrieb", items: [{ module: "offers", screen: "overview", label: "Übersicht" }, { module: "offers", screen: "offers", label: "Angebote" }, { module: "gone", screen: "x", label: "Weg" }] }],
  modules: { offers, customers },
};

const offer = (values: Partial<DataRecord>): DataRecord => ({ id: "o1", created_at: "", updated_at: "", created_by: null, updated_by: null, owner: null, _title: "AN-1", status: "draft", _actions: ["send_offer"], _can: { update: true, delete: true }, ...values });

describe("where a module's screens are", () => {
  it("opens a module at its first navigation item, or at its first screen that stands on its own", () => {
    expect(moduleStart(meta, "offers")).toBe("overview");
    expect(moduleStart(meta, "customers")).toBe("customers");
    expect(moduleStart(meta, "gone")).toBeNull();
  });

  it("has the declared items as a module's pages, or every screen but the record screens", () => {
    expect(moduleSubpages(meta, "offers").map((page) => page.label)).toEqual(["Übersicht", "Angebote"]);
    expect(moduleSubpages(meta, "customers")).toEqual([{ screen: "customers", label: "Kunden" }]);
    expect(moduleSubpages(meta, "gone")).toEqual([]);
  });


  it("gives a module whose navigation leaves the person no entry no pages and no start", () => {
    const hidden: Meta = { ...meta, navigation: [], modules: { offers: { ...offers, unlisted: true }, customers } };
    expect(moduleSubpages(hidden, "offers")).toEqual([]);
    expect(moduleStart(hidden, "offers")).toBeNull();
  });

  it.each([
    ["offer", "offers", "offer"],
    ["customers.customer", "customers", "customer"],
  ])("finds %s from the offers module", (reference, module, name) => {
    expect(entityAt(meta, "offers", reference)).toMatchObject({ module, name });
  });

  it("finds nothing for an entity the person may not see", () => {
    expect(entityAt(meta, "offers", "invoices.invoice")).toBeNull();
  });
});

describe("the record screen", () => {
  const screen = offers.screens.offer as RecordScreen;

  it("draws field sections as columns and the rest as tabs", () => {
    const { columns, tabs } = recordLayout(screen);
    expect(columns.map((section) => section.title)).toEqual(["Angebot", "Notizen"]);
    expect(tabs.map((section) => section.title)).toEqual(["Positionen"]);
  });

  it("turns a fourth field section into a tab", () => {
    const sections = ["A", "B", "C", "D"].map((title) => ({ title, fields: ["number"] }));
    const { columns, tabs } = recordLayout({ kind: "record", entity: "offer", title: "Angebot", sections });
    expect(columns).toHaveLength(3);
    expect(tabs.map((section) => section.title)).toEqual(["D"]);
  });

  it("asks in the form for what the screen shows and for required fields it leaves out, never for computed ones", () => {
    expect(formFields(offers.entities.offer!, screen)).toEqual(["customer", "status", "notes", "owner_note"]);
  });

  it("does not ask for a field the entity's actions set, unless it is required without a default", () => {
    expect(formFields(offers.entities.offer!, screen, offers.actions)).toEqual(["customer", "notes", "owner_note"]);
    const status = { ...offers.entities.offer!.fields.status!, default: undefined, required: true };
    const offer = { ...offers.entities.offer!, fields: { ...offers.entities.offer!.fields, status } };
    expect(formFields(offer, screen, offers.actions)).toEqual(["customer", "status", "notes", "owner_note"]);
  });

  it("asks for every editable field when there is no record screen, and never for the link to the parent", () => {
    expect(formFields(customers.entities.customer!, undefined)).toEqual(["name", "city"]);
    expect(formFields(offers.entities.offer_line!, undefined)).toEqual(["description", "quantity"]);
  });

  it("starts a form with the declared defaults", () => {
    expect(defaultValues(offers.entities.offer!.fields, ["customer", "status"], ME)).toEqual({ values: { status: "draft" }, titles: {} });
  });

  it("starts a form with what the words among the defaults stand for: today, this minute, the person who opens it", () => {
    const fields: Record<string, Field> = {
      day: { type: "date", label: "Datum", default: "today" },
      starts: { type: "datetime", label: "Beginn", default: "now" },
      fitter: { type: "person", label: "Monteur", default: "me" },
      note: { type: "text", label: "Notiz", default: "today" },
    };
    const now = new Date(2026, 10, 23, 8, 15, 42);
    expect(defaultValues(fields, ["day", "starts", "fitter", "note"], ME, now)).toEqual({
      values: { day: "2026-11-23", starts: new Date(2026, 10, 23, 8, 15).toISOString(), fitter: ME.id, note: "today" },
      titles: { fitter: ME.name },
    });
  });

  it.each([
    ["date", "today+7", "2026-11-30"],
    ["date", "today-1", "2026-11-22"],
    ["date", "today+40", "2027-01-02"],
    ["date", "2026-12-24", "2026-12-24"],
    ["text", "today+7", "today+7"],
  ] as const)("starts a %s field declared %s at %s", (type, declared, value) => {
    const fields: Record<string, Field> = { field: { type, label: "Feld", default: declared } };
    expect(defaultValues(fields, ["field"], ME, new Date(2026, 10, 23, 8, 15)).values).toEqual({ field: value });
  });

  it("puts a typed name into the required text field", () => {
    expect(nameField(customers.entities.customer!)).toBe("name");
    expect(nameField(offers.entities.offer!)).toBe("owner_note");
  });
});

describe("actions", () => {
  it("offers a record the actions the server says are available now, in declared order", () => {
    expect(recordActions(offers, "offer", offer({ _actions: ["accept_offer", "send_offer"] })).map(([name]) => name)).toEqual(["send_offer", "accept_offer"]);
    expect(recordActions(offers, "offer", offer({ _actions: [] }))).toEqual([]);
    expect(recordActions(offers, "offer_line", offer({ _actions: ["send_offer"] }))).toEqual([]);
  });

  it.each([
    ["send_offer", true],
    ["accept_offer", false],
  ])("%s asks first: %s", (name, asks) => {
    expect(needsDialog(offers.actions[name]!)).toBe(asks);
  });
});

describe("giving a choice field another value", () => {
  it.each<[string, Partial<DataRecord>, string, unknown]>([
    ["runs the action that sets the value", {}, "sent", { kind: "action", action: "send_offer" }],
    ["refuses while that action is not available", { status: "accepted", _actions: [] }, "sent", { kind: "refused", reason: "not_now", action: "Angebot senden" }],
    ["refuses an action even for someone who may write", { _actions: [] }, "accepted", { kind: "refused", reason: "not_now", action: "Als angenommen markieren" }],
    ["writes a value no action sets", { status: "sent", _actions: ["accept_offer"] }, "draft", { kind: "write" }],
    ["writes a value no action sets, here: declined", {}, "declined", { kind: "write" }],
    ["refuses a write from someone who may not change the record", { _can: { update: false, delete: false } }, "draft", { kind: "refused", reason: "not_allowed" }],
  ])("%s", (_, values, target, move) => {
    expect(fieldMove(offers, "offer", "status", offer(values), target)).toEqual(move);
  });

  it("never writes a computed field", () => {
    expect(fieldMove(offers, "offer", "total", offer({}), "1")).toEqual({ kind: "refused", reason: "not_allowed" });
  });
});

describe("a board's columns", () => {
  const card = (values: Partial<DataRecord>) => offer(values);
  const without = "Ohne Angabe";
  it.each<[string, Field, Partial<DataRecord>[], [string, string][]]>([
    ["one per option of a choice", offers.entities.offer!.fields.status!, [], [["draft", "Entwurf"], ["sent", "Gesendet"], ["accepted", "Angenommen"], ["declined", "Abgelehnt"]]],
    ["yes and no", { type: "bool" }, [], [["true", "Ja"], ["false", "Nein"]]],
    [
      "one per record the cards point at, by name, the cards that point at none last",
      { type: "ref", to: "customers.customer" },
      [{ customer: "c2", _refs: { customer: { entity: "customers.customer", id: "c2", title: "Zander" } } }, { customer: null }, { customer: "c1", _refs: { customer: { entity: "customers.customer", id: "c1", title: "Albers" } } }, { customer: "c2", _refs: { customer: { entity: "customers.customer", id: "c2", title: "Zander" } } }],
      [["c1", "Albers"], ["c2", "Zander"], ["", without]],
    ],
  ])("%s", (_, field, records, columns) => {
    expect(boardColumns(field, "customer", records.map(card), without).map(({ key, label }) => [key, label])).toEqual(columns);
  });

  it("puts an empty yes-or-no under no", () => {
    expect([boardKey({ type: "bool" }, null), boardKey({ type: "ref" }, null), boardKey({ type: "choice" }, "sent")]).toEqual(["false", "", "sent"]);
  });
});

describe("what fits", () => {
  it.each([
    [528, 44, 12],
    [527, 44, 11],
    [40, 44, 3],
  ])("%i px of %i px rows hold %i", (height, row, rows) => {
    expect(rowsThatFit(height, row)).toBe(rows);
  });

  it.each([
    [0, 12, 1],
    [12, 12, 1],
    [13, 12, 2],
  ])("%i records in pages of %i make %i pages", (total, size, pages) => {
    expect(pageCount(total, size)).toBe(pages);
  });
});

describe("status marks", () => {
  it.each([
    ["draft", "open"],
    ["sent", "neutral"],
    ["accepted", "good"],
    ["declined", "bad"],
  ])("%s reads as %s", (value, tone) => {
    expect(toneOf(offers.entities.offer!.fields.status!, value)).toBe(tone);
  });
});

// a German step reads as its English word: the workshop's apps name their steps in German
describe("a German step's tone", () => {
  const status = { type: "choice", label: "Status", options: [{ value: "offen", label: "Offen" }, { value: "in_arbeit", label: "In Arbeit" }, { value: "erledigt", label: "Erledigt" }, { value: "abgelehnt", label: "Abgelehnt" }, { value: "gekuendigt", label: "gekündigt" }] } as const;
  it.each([
    ["offen", "open"],
    ["in_arbeit", "neutral"],
    ["erledigt", "good"],
    ["abgelehnt", "bad"],
    ["gekuendigt", "bad"],
  ])("%s reads as %s", (value, tone) => expect(toneOf(status as never, value)).toBe(tone));
});

describe("room shared by what there is to read", () => {
  const fields = offers.entities.offer!.fields;
  const row = (values: Record<string, unknown>): DataRecord => ({ id: "1", _title: "", ...values }) as DataRecord;
  // Outside a browser a character counts 0.52 of the font size: 7.28 px in a value, 6.24 in a heading, 6.76 in a label.
  const [value, heading, label] = [7.28, 6.24, 6.76];

  it.each([
    ["a short value: the heading leads", ["owner_note"], [row({ owner_note: "ja" })], [10 * heading + 32]],
    ["the longest value leads", ["number"], [row({ number: "AN-2026-0001" }), row({ number: "AN-1" })], [12 * value + 32]],
    // a choice is picked in a new line: it keeps the room for that even when its label is short
    ["a choice has its mark and room to be picked", ["status"], [row({ status: "accepted" })], [Math.max(120, 10 * value + 18) + 32]],
    ["a very long text counts only so far", ["notes"], [row({ notes: "x".repeat(300) })], [300 + 32]],
    ["an unknown column gets the least", ["nothing"], [], [40 + 32]],
  ])("%s", (_name, columns, rows, weights) => {
    expect(columnWeights(fields, columns, rows).map(Math.round)).toEqual(weights.map(Math.round));
  });

  it("gives a section of a record the room of its longest label beside its longest value", () => {
    const record = row({ number: "AN-2026-0001", owner_note: "Bitte bis Freitag kommen", status: "draft" });
    expect(sectionNeed({ title: "Kurz", fields: ["number"] }, fields, record).need).toBeCloseTo(6 * label + 12 + 12 * value + 12);
    expect(sectionNeed({ title: "Lang", fields: ["number", "owner_note"] }, fields, record).need).toBeCloseTo(10 * label + 12 + 24 * value + 12);
  });

  it("says the least a section can do with before it goes to the next row: its label beside a short value", () => {
    const record = row({ owner_note: "Bitte bis Freitag kommen" });
    expect(sectionNeed({ title: "Lang", fields: ["owner_note"] }, fields, record).least).toBeCloseTo(10 * label + 12 + 80 + 12);
  });
});

describe("whether a related record is offered", () => {
  const order = { label: { one: "Auftrag", many: "Aufträge" }, parent: null, can: { read: true, create: true }, fields: { rental_lines: { type: "int" }, status: { type: "choice" }, total: { type: "money" } } } as unknown as Entity;
  it.each([
    ["rental_lines > 0 and status != 'cancelled'", { rental_lines: 2, status: "open" }, true],
    ["rental_lines > 0 and status != 'cancelled'", { rental_lines: 0, status: "open" }, false],
    ["rental_lines > 0", { status: "open" }, false],
    ["total == 45", { total: "45.00" }, true],
  ])("%s on %j: %s", (condition, values, expected) => {
    expect(holdsFor(condition, order, { id: "o1", ...values } as unknown as DataRecord, "p1")).toBe(expected);
  });
});

describe("the tabs of the records that point here", () => {
  const group = (module: string, entity: string, via: string): RelatedGroup => ({ module, entity, via, label: entity, total: 0, items: [] });
  const RETURNS = group("orders", "order_return", "order");
  const CHARGED = group("orders", "order_return", "charged_order");
  const INVOICES = group("invoices", "invoice", "order");
  const TASKS = group("tasks", "task", "order");
  const screen = (related: RecordScreen["related"], others?: boolean): RecordScreen => ({ kind: "record", entity: "order", title: "Auftrag", sections: [], related, others });
  const shown = (related: RecordScreen["related"], others?: boolean) => relatedGroups(screen(related, others), "orders", [TASKS, CHARGED, RETURNS, INVOICES]).map((one) => `${one.entity}.${one.via}`);

  it.each([
    ["without `related` every group, as it comes", undefined, ["task.order", "order_return.charged_order", "order_return.order", "invoice.order"]],
    ["the declared first, in their order, the others after them", [{ entity: "invoices.invoice", columns: [] }], ["invoice.order", "task.order", "order_return.charged_order", "order_return.order"]],
    ["an entity declared with its `via` only through it", [{ entity: "invoices.invoice", columns: [] }, { entity: "order_return", via: "order", columns: [] }], ["invoice.order", "order_return.order", "task.order"]],
  ])("%s", (_name, related, expected) => {
    expect(shown(related)).toEqual(expected);
  });

  it("with `others: false` only the declared ones", () => {
    expect(shown([{ entity: "invoices.invoice", columns: [] }], false)).toEqual(["invoice.order"]);
    expect(shown(undefined, false)).toEqual([]);
  });
});

describe("the columns of a record's lines", () => {
  // an order's lines: the article, its text, its kind, two days and the three amounts
  const LINES: LineColumn[] = [
    { name: "product", need: 250, text: true, keep: true },
    { name: "description", need: 300, text: true, keep: false },
    { name: "kind", need: 150, text: false, keep: false },
    { name: "starts_on", need: 160, text: false, keep: false },
    { name: "ends_on", need: 160, text: false, keep: false },
    { name: "price", need: 120, text: false, keep: true },
    { name: "amount", need: 110, text: false, keep: true },
  ];
  const all = LINES.map((column) => column.name);

  it.each([
    ["all at their width where there is room", 1400, all, [250, 300, 150, 160, 160, 120, 110]],
    ["the texts shorten by how much longer than the least they are", 1150, all, [250 - (100 / 270) * 110, 300 - (100 / 270) * 160, 150, 160, 160, 120, 110]],
    ["the last column that is no amount stands under the line", 900, ["product", "description", "kind", "starts_on", "price", "amount"], [250 - (190 / 270) * 110, 300 - (190 / 270) * 160, 150, 160, 120, 110]],
    ["before the measuring, all are there", null, all, [250, 300, 150, 160, 160, 120, 110]],
    ["the first and the amounts stay however narrow", 100, ["product", "price", "amount"], [140, 120, 110]],
  ])("%s", (_name, room, shown, widths) => {
    const fitted = fitLines(LINES, room);
    expect(fitted.shown).toEqual(shown);
    expect(fitted.widths.map(Math.round)).toEqual(widths.map(Math.round));
  });
});

describe("readsNothing", () => {
  const closed: Module = { ...offers, entities: { ...offers.entities, offer: { ...offers.entities.offer!, can: { read: false, create: false } } } };
  const tile = { label: "Offen", entity: "offer", metric: "count" as const, where: {} };

  it.each([
    ["a list of records the person may read", offers, "offers", false],
    ["a list of records the person may not read", closed, "offers", true],
    ["a board and a record page of them", closed, "pipeline", true],
    ["a dashboard without parts", closed, "overview", false],
  ])("%s", (_, found, name, expected) => {
    expect(readsNothing(found, found.screens[name]!)).toBe(expected);
  });

  it("says a dashboard reads nothing only when none of its parts does", () => {
    const dashboard = { kind: "dashboard" as const, title: "Übersicht", tiles: [tile], lists: [] };
    expect(readsNothing(closed, dashboard)).toBe(true);
    expect(readsNothing(offers, dashboard)).toBe(false);
  });
});

describe("a module's further entries and the tones of its options", () => {
  const withAdmin: Meta = {
    ...meta,
    navigation: [
      { group: "Vertrieb", items: [{ module: "offers", screen: "overview", label: "Übersicht", icon: "layout-dashboard" }, { module: "offers", screen: "offers", label: "Angebote" }] },
      { group: "Verwaltung", items: [{ module: "offers", screen: "pipeline", label: "Pipeline", entry: "Angebote verwalten" }] },
    ],
  };

  it("counts a further entry's items among the module's pages, after the main ones, with the entry's group and title", () => {
    const adminFirst: Meta = { ...withAdmin, navigation: withAdmin.navigation.toReversed() };
    const pages = [{ screen: "overview", label: "Übersicht", icon: "layout-dashboard" }, { screen: "offers", label: "Angebote" }, { screen: "pipeline", label: "Pipeline", under: "Verwaltung", entry: "Angebote verwalten" }];
    expect(moduleSubpages(withAdmin, "offers")).toEqual(pages);
    expect(moduleSubpages(adminFirst, "offers")).toEqual(pages);
    expect(moduleStart(adminFirst, "offers")).toBe("overview");
  });

  it("colours an option as the manifest says, and otherwise keeps marks calm", () => {
    const status: Field = { type: "choice", options: [{ value: "draft", label: "Entwurf", tone: "yellow" }, { value: "sent", label: "Gesendet" }, { value: "accepted", label: "Angenommen", tone: "purple" }] };
    expect([toneOf(status, "draft"), toneOf(status, "sent"), toneOf(status, "accepted")]).toEqual(["yellow", "neutral", "purple"]);
  });
});
