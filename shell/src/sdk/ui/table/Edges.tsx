import { useState, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { RoleMatrix } from "../role-matrix/RoleMatrix";
import { suggestRights } from "./roles";
import { STRONG, TEXT } from "../style";
import { DataTable } from "./DataTable";
import { COLUMNS, CUSTOMERS, orders } from "./example";
import type { DataTableProps, Person, Role, Row, TableColumn } from "./types";

// The table's edge cases for the gallery, beside its example: many people and labels in a cell, links, words without
// spaces, millions, minus, gaps of every type, a division by zero, rows without a maker under „nur eigene“, empty
// tables, one row, 30 columns over 5.000 rows, 320 px, and role matrices of 1, 6 and 10 roles. Data of the neutral
// Musterfirma, made up.

const CREW: Person[] = [
  { id: "p-lena", name: "Lena Hartmann" },
  { id: "p-jonas", name: "Jonas Weber" },
  { id: "p-mia", name: "Mia Schulz" },
  { id: "p-tim", name: "Tim Becker" },
  { id: "p-sara", name: "Sara Klein" },
  { id: "p-paul", name: "Paul Wagner" },
  { id: "p-emma", name: "Emma Wolf" },
  { id: "p-noah", name: "Noah Schröder" },
  { id: "p-lea", name: "Lea Neumann" },
  { id: "p-ben", name: "Ben Schwarz" },
  { id: "p-hannah", name: "Hannah Zimmermann" },
  { id: "p-elias", name: "Elias Braun" },
];

const WORK = ["Wartung", "Montage", "Reparatur", "Beratung", "Notdienst", "Planung", "Abnahme", "Förderantrag"];

const EDGE_COLUMNS: TableColumn[] = [
  { key: "auftrag", label: "Auftrag" },
  { key: "team", label: "Team", type: "person", multiple: true, people: CREW },
  { key: "leistung", label: "Leistung", type: "labels", options: WORK.map((value) => ({ value })) },
  { key: "kunden", label: "Kunden", type: "link", targets: CUSTOMERS },
  {
    key: "status",
    label: "Status",
    type: "status",
    options: [{ value: "angebot", label: "Angebot" }, { value: "beauftragt", label: "Beauftragt", tone: "blue" }, { value: "erledigt", label: "Erledigt", tone: "green" }, { value: "abgelehnt", label: "Abgelehnt, Kunde hat anders entschieden" }],
  },
  { key: "betrag", label: "Auftragswert", type: "money" },
  { key: "stunden", label: "Stunden", type: "number", unit: "Std." },
  { key: "je_stunde", label: "Wert je Stunde", type: "formula", formula: "betrag / stunden", format: "money", info: "Auftragswert durch Stunden; ohne Stunden bleibt es leer." },
  { key: "anteil", label: "Anteil", type: "percent" },
  { key: "faellig", label: "Fällig am", type: "date" },
  { key: "erledigt", label: "Erledigt", type: "check" },
  { key: "kennung", label: "Kennung" },
  { key: "unterlagen", label: "Unterlagen", type: "url" },
  { key: "created_by", label: "Angelegt von", type: "person", people: CREW },
];

const pickOf = <T,>(list: T[], start: number, count: number) => Array.from({ length: count }, (_, index) => list[(start + index) % list.length] as T);

// one of each edge per row, then the same again with other values, 60 rows to scroll
function edgeRows(): Row[] {
  const jobs = ["Heizungswartung", "Wärmepumpe einbauen", "Badsanierung im Altbau mit Fußbodenheizung und barrierefreier Dusche", "Rohrbruch beheben", "Hydraulischer Abgleich"];
  return Array.from({ length: 60 }, (_, index) => {
    const kind = index % 10;
    const many = kind === 1 || kind === 6;
    const row: Row = {
      id: `g-${index + 1}`,
      auftrag: jobs[index % jobs.length],
      team: pickOf(CREW, index, many ? 7 + (index % 5) : (index % 3) + 1).map((person) => person.id),
      leistung: pickOf(WORK, index, many ? WORK.length : (index % 3) + 1),
      kunden: pickOf(CUSTOMERS, index, many ? 5 : 1).map((customer) => customer.id),
      status: ["angebot", "beauftragt", "erledigt", "abgelehnt"][index % 4],
      betrag: [18_400, 12_500_000, -3_250.5, 940, 48_750_000.99][index % 5],
      stunden: kind === 5 ? 0 : 6 + (index % 9) * 4.5,
      anteil: [0.25, -0.1, 1.5, 0.033][index % 4],
      faellig: `2027-0${(index % 9) + 1}-1${index % 10}`,
      erledigt: index % 3 === 0,
      kennung: kind === 8 ? `MF-2026-AUFTRAG-${String(118 + index).padStart(7, "0")}-WAERMEPUMPE-NORD-NACHTRAG` : `A-2026-${118 + index}`,
      unterlagen: `https://ablage.musterfirma.example/auftraege/2026/A-2026-${String(118 + index).padStart(6, "0")}/angebot-final-unterschrieben.pdf`,
      created_by: kind === 7 ? undefined : (["p-lena", "p-jonas"][index % 2] as string),
    };
    // every type without a value
    if (kind === 2) for (const column of EDGE_COLUMNS) if (column.key !== "auftrag") delete row[column.key];
    return row;
  });
}

// 30 fields: the orders' 15 and 15 more an office keeps beside them
const MORE: [string, string, TableColumn["type"]][] = [
  ["material", "Material", "money"],
  ["anfahrt", "Anfahrt", "money"],
  ["km", "Kilometer", "number"],
  ["ort", "Ort", "text"],
  ["plz", "PLZ", "text"],
  ["objekt", "Objekt", "text"],
  ["termin", "Termin", "date"],
  ["abnahme", "Abnahme", "date"],
  ["garantie", "Garantie bis", "date"],
  ["foerderung", "Förderung", "check"],
  ["angebot_nr", "Angebot", "text"],
  ["rechnung_nr", "Rechnung", "text"],
  ["skonto", "Skonto", "percent"],
  ["notiz", "Notiz", "text"],
  ["ansprechpartner", "Ansprechpartner", "text"],
];
const WIDE_COLUMNS: TableColumn[] = [...COLUMNS, ...MORE.map(([key, label, type]) => ({ key, label, type }))];
const wideRows = () =>
  orders(5000).map((row, index) => ({
    ...row,
    material: 120 + (index % 17) * 35.5,
    anfahrt: 45,
    km: (index % 60) + 3,
    ort: ["Musterstadt", "Beispielhausen", "Musterdorf"][index % 3],
    plz: `0${10115 + (index % 80)}`.slice(-5),
    objekt: index % 4 ? "Einfamilienhaus" : "Mehrfamilienhaus, 12 Parteien",
    termin: row.faellig,
    abnahme: index % 3 ? null : row.faellig,
    garantie: "2031-12-31",
    foerderung: index % 5 === 0,
    angebot_nr: `AN-${10000 + index}`,
    rechnung_nr: index % 2 ? `RE-${20000 + index}` : null,
    skonto: index % 4 ? 0.02 : null,
    notiz: index % 7 ? null : "Schlüssel beim Hausmeister",
    ansprechpartner: "Frau Musterfrau",
  }));

// three columns in a whole row: a day, words and an amount with a minus; the table spans its card, no amount is cut
const BOOKING_COLUMNS: TableColumn[] = [
  { key: "datum", label: "Datum", type: "date" },
  { key: "bezeichnung", label: "Bezeichnung" },
  { key: "betrag", label: "Betrag", type: "money" },
];
const BOOKINGS: Row[] = [
  { id: "b-1", datum: "2026-11-03", bezeichnung: "Abschlag Heizungstausch Musterstraße 4", betrag: 10_300 },
  { id: "b-2", datum: "2026-11-07", bezeichnung: "Material Großhandel", betrag: -5_400 },
  { id: "b-3", datum: "2026-11-14", bezeichnung: "Miete Lager", betrag: -1_250 },
  { id: "b-4", datum: "2026-11-21", bezeichnung: "Leasing Transporter", betrag: -12_150 },
];

// the table as an app holds it, with every change written back
function Live(props: Omit<DataTableProps, "rows" | "onChange" | "onCreate" | "onDelete"> & { rows: Row[]; create?: boolean }) {
  const { rows: first, create = true, ...rest } = props;
  const [rows, setRows] = useState(first);
  return (
    <DataTable
      {...rest}
      rows={rows}
      onChange={(id, field, value) => setRows((old) => old.map((row) => (String(row.id) === id ? { ...row, [field]: value } : row)))}
      onCreate={create ? (values) => setRows((old) => [...old, { id: `neu-${old.length + 1}`, created_by: rest.rights?.me, ...values }]) : undefined}
      onDelete={(ids) => setRows((old) => old.filter((row) => !ids.includes(String(row.id))))}
      onOpen={() => undefined}
    />
  );
}

const ROLE_NAMES = ["Inhaberin", "Büro", "Vertrieb", "Meister", "Monteur", "Azubi", "Buchhaltung", "Lager", "Kundendienst", "Aushilfe"];
const rolesOf = (count: number): Role[] => ROLE_NAMES.slice(0, count).map((name) => ({ id: name.toLowerCase(), name }));
// the orders' fields without money and calculation
const PLAIN = COLUMNS.filter((column) => !["satz", "rabatt", "summe"].includes(column.key));

function Matrix({ count, columns, ghost }: { count: number; columns: TableColumn[]; ghost: boolean }) {
  const roles = rolesOf(count);
  const [rights, setRights] = useState(() => suggestRights(columns, roles));
  const [selected, setSelected] = useState(roles[0]?.id);
  return <RoleMatrix title={`${count} ${count === 1 ? "Rolle" : "Rollen"}`} roles={roles} columns={columns} rights={rights} noun="Aufträge" selected={selected} onSelect={setSelected} onChange={(id, next) => setRights((old) => ({ ...old, [id]: next }))} ghost={ghost} />;
}

function Case({ words, children, wide = true }: { words: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", wide && "col-span-full")}>
      {children}
      <p className={cn(TEXT, "px-1")}>{words}</p>
    </div>
  );
}

export function TableEdges({ ghost }: { ghost: boolean }) {
  const [edge] = useState(edgeRows);
  const [wide] = useState(wideRows);
  const [few] = useState(() => orders(12));
  return (
    <article id="table-grenzfaelle" data-component="table-grenzfaelle" className="col-span-full flex min-w-0 flex-col gap-3">
      <div className="grid grid-cols-3 gap-6 max-[64rem]:grid-cols-1 narrow:gap-8">
        <Case words="Viele Werte je Zelle, Millionen, Minus, Lücken, Division durch 0, lange Kennungen; nur eigene Zeilen">
          <Live title="Grenzfälle" noun={["Auftrag", "Aufträge"]} columns={EDGE_COLUMNS} rows={edge} rights={{ rows: "own", me: "p-lena", columns: { created_by: "read" } }} height={560} ghost={ghost} />
        </Case>
        <Case words="Leer, mit Anlegen" wide={false}>
          <Live title="Leer" noun={["Auftrag", "Aufträge"]} columns={COLUMNS.slice(0, 6)} rows={[]} height={300} ghost={ghost} />
        </Case>
        <Case words="Leer, nur lesen" wide={false}>
          <Live title="Leer" noun={["Auftrag", "Aufträge"]} columns={COLUMNS.slice(0, 6)} rows={[]} create={false} height={300} ghost={ghost} />
        </Case>
        <Case words="Eine Zeile" wide={false}>
          <Live title="Eine Zeile" noun={["Auftrag", "Aufträge"]} columns={COLUMNS.slice(0, 6)} rows={few.slice(0, 1)} height={300} ghost={ghost} />
        </Case>
        <Case words="Drei Spalten über die ganze Breite, Beträge mit Minus">
          <Live title="Buchungen" noun={["Buchung", "Buchungen"]} columns={BOOKING_COLUMNS} rows={BOOKINGS} height={340} ghost={ghost} />
        </Case>
        <Case words="30 Spalten, 5.000 Zeilen">
          <Live title="30 Spalten" noun={["Auftrag", "Aufträge"]} columns={WIDE_COLUMNS} rows={wide} height={560} ghost={ghost} />
        </Case>
        <Case words="320 px breit" wide={false}>
          <div className="w-[320px] max-w-full">
            <Live title="Schmal" noun={["Auftrag", "Aufträge"]} columns={COLUMNS} rows={few} height={480} ghost={ghost} />
          </div>
        </Case>
        <Case words="1, 6 (ohne Geldfelder) und 10 Rollen">
          <div className="flex flex-col gap-6">
            <Matrix count={1} columns={COLUMNS} ghost={ghost} />
            <Matrix count={6} columns={PLAIN} ghost={ghost} />
            <Matrix count={10} columns={COLUMNS} ghost={ghost} />
          </div>
        </Case>
      </div>
      <div className="flex flex-col gap-0.5 px-1">
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-small">
          <span className={STRONG}>Tabelle · Grenzfälle</span>
          <code className="text-(--ui-muted)">{"<DataTable />"}</code>
        </p>
      </div>
    </article>
  );
}
