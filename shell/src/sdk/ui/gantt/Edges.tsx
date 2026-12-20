import { useState } from "react";
import { localDay } from "../../../lib/format";
import { Ranking } from "../ranking/Ranking";
import { TEXT } from "../style";
import { GanttChart } from "./GanttChart";

// The gantt's edge cases for the gallery, beside its example: a team's holiday calendar of 34 requests around today,
// more than the card holds; and a planning of Einsätze as a workshop builds it (one row per Einsatz, named
// „Monteur: Ort“, beside a ranking), with 5, 20, 30 and 150 rows and with long names. Data of the neutral
// Musterfirma, made up.

const PEOPLE = ["Büro 1", "Büro 2", "Büro 3", "Büro 4", "Werkstatt 1", "Werkstatt 2", "Werkstatt 3", "Werkstatt 4", "Lager 1", "Lager 2", "Montage 1", "Montage 2"];
const KINDS = ["Erholungsurlaub", "Sonderurlaub", "Bildungsurlaub"];
const DAY_MS = 86_400_000;

// days from today: [first, length]; three run today, the rest before and after
const SPANS = [-40, -33, -29, -24, -21, -18, -15, -12, -9, -7, -4, -2, -1, 0, 3, 5, 8, 11, 14, 17, 20, 24, 27, 31, 34, 38, 42, 45, 49, 53, 57, 61, 66, 70].map((from, at) => [from, [3, 5, 1, 10, 2, 4][at % 6] ?? 3] as const);

const dayFrom = (offset: number) => new Date(Date.parse(`${localDay(new Date())}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);

function holidays() {
  return SPANS.map(([from, length], at) => ({ id: `u${at + 1}`, mitarbeiter: PEOPLE[(at * 5) % PEOPLE.length], typ: KINDS[at % 7 === 0 ? 1 : at % 5 === 0 ? 2 : 0], start: dayFrom(from), ende: dayFrom(from + length - 1) }));
}

type Einsatz = { id: string; monteur: string; ort: string; start: string; end: string };

// the workshop's own sample of an Einsatzplanung: 20 Einsätze of four Monteure, days from today
const SAMPLE: [string, string, number, number][] = [
  ["Ben Hoffmann", "Inventur 1", 8, 11],
  ["Anna Keller", "Einrichtung 2", 0, 10],
  ["David Schulz", "Einrichtung 3", 21, 34],
  ["Anna Keller", "Planung 4", 0, 1],
  ["David Schulz", "Inventur 5", 8, 13],
  ["David Schulz", "Schulung 6", 10, 20],
  ["Clara Wagner", "Planung 7", -12, 0],
  ["Anna Keller", "Planung 8", -64, -64],
  ["Ben Hoffmann", "Einrichtung 9", 14, 17],
  ["David Schulz", "Schulung 10", 5, 14],
  ["David Schulz", "Abnahme 11", -27, -25],
  ["Anna Keller", "Lieferung 12", 0, 11],
  ["Anna Keller", "Lieferung 13", 3, 13],
  ["Clara Wagner", "Aufbau 14", 26, 27],
  ["Anna Keller", "Lieferung 15", 0, 0],
  ["Clara Wagner", "Planung 16", 22, 32],
  ["Anna Keller", "Planung 17", 38, 50],
  ["Ben Hoffmann", "Abholung 18", -15, -9],
  ["David Schulz", "Beratung 19", -1, 9],
  ["Anna Keller", "Abnahme 20", 0, 1],
];

const MONTEURE = ["Anna Keller", "Ben Hoffmann", "Clara Wagner", "David Schulz", "Elif Yılmaz", "Felix Braun", "Greta Neumann", "Hannes Vogel", "Ida Schröder", "Jonas Krüger", "Katrin Lange", "Lukas Becker"];
const LONG = ["Maximilian Schneider-Hohenberg", "Anna-Lena Kowalczyk-Brandt", "Konstantin von Wartenberg", "Friederike Oberhauser"];
const WORK = ["Inventur", "Einrichtung", "Planung", "Schulung", "Abnahme", "Lieferung", "Aufbau", "Abholung", "Beratung", "Wartung"];
const LONG_WORK = ["Wartung Kälteanlage Großküche Nordstadt", "Inbetriebnahme Lüftung Turnhalle Am Wiesengrund", "Austausch Heizungsverteilung Seniorenheim Lindenhof", "Abnahme Brandschutzklappen Bauabschnitt 2"];

// `count` Einsätze for `people`, each person's one after the other from before today on, some overlapping;
// the same on every load (a fixed seed)
function planned(count: number, people: string[], work = WORK): Einsatz[] {
  let seed = 7;
  const next = (below: number) => ((seed = (seed * 16_807) % 2_147_483_647) % below + below) % below;
  const free = people.map(() => -Math.round((3 * count) / people.length) - next(8));
  return Array.from({ length: count }, (_, at) => {
    const who = at % people.length;
    const length = 1 + next(9);
    const from = (free[who] ?? 0) - (next(6) === 0 ? 3 : 0);
    free[who] = from + length + next(4);
    return { id: `e${at + 1}`, monteur: people[who] ?? "", ort: `${work[next(work.length)]} ${at + 1}`, start: dayFrom(from), end: dayFrom(from + length - 1) };
  });
}

// as the workshop's page writes them: a row per Einsatz, „Monteur: Ort“
const asRows = (list: Einsatz[]) => list.map((one) => ({ id: one.id, label: `${one.monteur}: ${one.ort}`, start: one.start, end: one.end }));
const days = (one: Einsatz) => Math.round((Date.parse(one.end) - Date.parse(one.start)) / DAY_MS) + 1;
const workload = (list: Einsatz[]) =>
  Object.entries(list.reduce<Record<string, number>>((sum, one) => ({ ...sum, [one.monteur]: (sum[one.monteur] ?? 0) + days(one) }), {}))
    .map(([label, value]) => ({ label, value }))
    .sort((left, right) => right.value - left.value);

const CASES: { id: string; words: string; list: () => Einsatz[] }[] = [
  { id: "einsatz-20", words: "Wie in der Einsatzplanung des Workshops: 20 Einsätze von vier Monteuren, eine Zeile je Einsatz übergeben.", list: () => SAMPLE.map(([monteur, ort, from, to], at) => ({ id: `s${at + 1}`, monteur, ort, start: dayFrom(from), end: dayFrom(to) })) },
  { id: "einsatz-5", words: "5 Einsätze, jeder Monteur einmal.", list: () => planned(5, MONTEURE.slice(0, 5)) },
  { id: "einsatz-30", words: "30 Einsätze von sechs Monteuren.", list: () => planned(30, MONTEURE.slice(0, 6)) },
  { id: "einsatz-150", words: "150 Einsätze von zwölf Monteuren.", list: () => planned(150, MONTEURE) },
  { id: "einsatz-lang", words: "Lange Namen und Orte.", list: () => planned(16, LONG, LONG_WORK) },
];

function Planning({ id, words, list, ghost }: { id: string; words: string; list: () => Einsatz[]; ghost: boolean }) {
  const [einsaetze] = useState(list);
  return (
    <article id={`gantt-${id}`} data-component={`gantt-${id}`} className="col-span-full flex min-w-0 flex-col gap-3">
      <div className="grid grid-cols-12 gap-4 narrow:grid-cols-1">
        <div className="col-span-8 flex min-w-0 flex-col narrow:col-span-1">
          <GanttChart title="Geplante Einsätze" rows={asRows(einsaetze)} start="start" end="end" label="label" ghost={ghost} />
        </div>
        <div className="col-span-4 flex min-w-0 flex-col narrow:col-span-1">
          <Ranking title="Einsatztage pro Monteur" rows={workload(einsaetze)} format="number" ghost={ghost} />
        </div>
      </div>
      <p className={TEXT}>{words}</p>
    </article>
  );
}

export function GanttEdges({ ghost }: { ghost: boolean }) {
  const [rows] = useState(holidays);
  return (
    <>
      <article id="gantt-grenzfaelle" data-component="gantt-grenzfaelle" className="flex min-w-0 flex-col gap-3 self-start">
        <GanttChart title="Team-Urlaubskalender" rows={rows} start="start" end="ende" label="mitarbeiter" group="typ" ghost={ghost} info="Wer wann frei hat." />
        <p className={TEXT}>34 Einträge, mehr als die Karte fasst: die wichtigsten zuerst, der Rest per Tipp.</p>
      </article>
      {CASES.map((one) => (
        <Planning key={one.id} {...one} ghost={ghost} />
      ))}
    </>
  );
}
