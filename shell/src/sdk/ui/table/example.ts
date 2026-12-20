import { suggestRights } from "./roles";
import type { Person, Role, Row, TableColumn, TableRights, Target } from "./types";

// Sample data of the neutral „Musterfirma“, a heating and plumbing business: its orders with customer, status, who
// is on it, hours, rate, discount and the sum worked out from them. Customers, people, addresses and numbers are
// made up (phone numbers from the range kept for films, 030 23125 …; addresses on .example).

export const PEOPLE: Person[] = [
  { id: "p-lena", name: "Lena Hartmann" },
  { id: "p-jonas", name: "Jonas Weber" },
  { id: "p-mia", name: "Mia Schulz" },
  { id: "p-tim", name: "Tim Becker" },
  { id: "p-sara", name: "Sara Klein" },
  { id: "p-paul", name: "Paul Wagner" },
];

export const CUSTOMERS: Target[] = [
  { id: "k-nord", title: "Musterkunde Nord" },
  { id: "k-sued", title: "Musterkunde Süd" },
  { id: "k-west", title: "Musterkunde West" },
  { id: "k-ost", title: "Musterkunde Ost" },
  { id: "k-mitte", title: "Musterkunde Mitte" },
  { id: "k-hv", title: "Musterhausverwaltung" },
  { id: "k-praxis", title: "Musterpraxis am Markt" },
  { id: "k-kita", title: "Musterkita Lindenweg" },
];

export const COLUMNS: TableColumn[] = [
  { key: "auftrag", label: "Auftrag", info: "Was zu tun ist, in wenigen Worten." },
  { key: "kunde", label: "Kunde", type: "link", targets: CUSTOMERS },
  {
    key: "status",
    label: "Status",
    type: "status",
    options: [
      { value: "anfrage", label: "Anfrage", tone: "gray" },
      { value: "angebot", label: "Angebot", tone: "gray" },
      { value: "beauftragt", label: "Beauftragt", tone: "blue" },
      { value: "erledigt", label: "Erledigt", tone: "green" },
      { value: "abgelehnt", label: "Abgelehnt", tone: "red" },
    ],
  },
  {
    key: "leistung",
    label: "Leistung",
    type: "labels",
    options: [{ value: "Wartung" }, { value: "Montage" }, { value: "Reparatur" }, { value: "Beratung" }, { value: "Notdienst" }],
  },
  { key: "team", label: "Team", type: "person", multiple: true, people: PEOPLE },
  { key: "stunden", label: "Stunden", type: "number", unit: "Std." },
  { key: "satz", label: "Stundensatz", type: "money", per: "Std." },
  { key: "rabatt", label: "Rabatt", type: "percent" },
  { key: "summe", label: "Summe", type: "formula", formula: "stunden * satz * (1 - rabatt)", format: "money", info: "Stunden mal Stundensatz, abzüglich Rabatt." },
  { key: "faellig", label: "Fällig am", type: "date" },
  { key: "abgerechnet", label: "Abgerechnet", type: "check" },
  { key: "email", label: "E-Mail", type: "email" },
  { key: "telefon", label: "Telefon", type: "phone" },
  { key: "unterlagen", label: "Unterlagen", type: "url" },
  { key: "created_by", label: "Angelegt von", type: "person", people: PEOPLE, info: "Wer den Auftrag angelegt hat. Setzt die App selbst." },
];

const JOBS: [string, string[], number][] = [
  ["Heizungswartung", ["Wartung"], 2],
  ["Gastherme tauschen", ["Montage"], 9],
  ["Badsanierung", ["Montage", "Beratung"], 46],
  ["Wärmepumpe einbauen", ["Montage", "Beratung"], 38],
  ["Rohrbruch beheben", ["Reparatur", "Notdienst"], 3],
  ["Thermostate tauschen", ["Montage"], 4],
  ["Lüftungsanlage warten", ["Wartung"], 3],
  ["Fußbodenheizung prüfen", ["Wartung", "Reparatur"], 5],
  ["Warmwasserspeicher tauschen", ["Montage"], 7],
  ["Hydraulischer Abgleich", ["Beratung", "Wartung"], 6],
  ["Solarthermie warten", ["Wartung"], 3],
  ["Heizkörper montieren", ["Montage"], 8],
  ["Legionellenprüfung", ["Wartung"], 2],
  ["Enthärtungsanlage einbauen", ["Montage"], 5],
  ["Dusche barrierefrei umbauen", ["Montage", "Beratung"], 22],
  ["Abfluss reinigen", ["Reparatur"], 1.5],
];
const STATUSES = ["anfrage", "angebot", "angebot", "beauftragt", "beauftragt", "beauftragt", "erledigt", "erledigt", "abgelehnt"];
const RATES = [68, 72, 78, 85];
const DISCOUNTS = [0, 0, 0, 0.03, 0.05, 0.1];
const FIELD = ["p-tim", "p-sara", "p-paul"];
const MAKERS = ["p-lena", "p-jonas", "p-jonas", "p-mia"];
const MAIL: Record<string, string> = {
  "k-nord": "nord",
  "k-sued": "sued",
  "k-west": "west",
  "k-ost": "ost",
  "k-mitte": "mitte",
  "k-hv": "hausverwaltung",
  "k-praxis": "praxis",
  "k-kita": "kita",
};

// a fixed sequence, so the sample reads the same on every load
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const pick = <T,>(next: () => number, list: T[]): T => list[Math.floor(next() * list.length)] as T;

export function orders(count: number, seed = 118): Row[] {
  const next = random(seed);
  const start = new Date(2026, 11, 1);
  return Array.from({ length: count }, (_, index) => {
    const [job, labels, hours] = pick(next, JOBS);
    const customer = pick(next, CUSTOMERS);
    const status = pick(next, STATUSES);
    const due = new Date(start);
    due.setDate(start.getDate() + Math.floor(next() * 70) - 10);
    const team = [pick(next, FIELD)];
    if (hours > 8 && next() > 0.3) team.push(pick(next, FIELD.filter((id) => id !== team[0])));
    const number = 118 + index;
    const worked = status === "anfrage" ? null : Math.round(hours * (0.8 + next() * 0.5) * 2) / 2;
    return {
      id: `a-${number}`,
      auftrag: job,
      kunde: customer.id,
      status,
      leistung: labels,
      team,
      stunden: worked,
      satz: pick(next, RATES),
      rabatt: pick(next, DISCOUNTS),
      faellig: `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`,
      abgerechnet: status === "erledigt" && next() > 0.35,
      email: `service@${MAIL[customer.id]}.musterkunde.example`,
      telefon: `030 23125 ${String(400 + (index % 99)).padStart(3, "0")}`,
      unterlagen: `https://ablage.musterfirma.example/A-2026-${number}`,
      created_by: pick(next, MAKERS),
    };
  });
}

// Three roles of the Musterfirma and what each may do with the orders.
export const ROLES: Role[] = [
  { id: "inhaberin", name: "Inhaberin" },
  { id: "vertrieb", name: "Vertrieb" },
  { id: "monteur", name: "Monteur" },
];

// who the sample looks through, per role
export const ME: Record<string, string> = { inhaberin: "p-lena", vertrieb: "p-jonas", monteur: "p-tim" };

export const RIGHTS: Record<string, TableRights> = {
  inhaberin: { columns: { created_by: "read" }, rows: "all", me: ME.inhaberin, create: true, delete: true },
  vertrieb: {
    columns: { rabatt: "read", abgerechnet: "read", created_by: "read" },
    rows: "own",
    me: ME.vertrieb,
    create: true,
    delete: true,
  },
  monteur: {
    columns: {
      auftrag: "read",
      kunde: "read",
      leistung: "read",
      team: "read",
      satz: "hidden",
      rabatt: "hidden",
      summe: "hidden",
      faellig: "read",
      abgerechnet: "hidden",
      email: "read",
      telefon: "read",
      unterlagen: "read",
      created_by: "hidden",
    },
    rows: "all",
    me: ME.monteur,
    create: false,
    delete: false,
  },
};

// what the system proposes before anyone decided, each role looking through its sample person
export const SUGGESTED: Record<string, TableRights> = Object.fromEntries(Object.entries(suggestRights(COLUMNS, ROLES)).map(([id, rights]) => [id, { ...rights, me: ME[id] }]));
