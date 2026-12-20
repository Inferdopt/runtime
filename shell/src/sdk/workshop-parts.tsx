import { useState, type ReactElement } from "react";
import { BarChart, BigNumber, Button, CreateBanner, Dialog, DownloadButton, Form, format, List, Overview, PageGrid, PagePart, Place, SideSheet, TextInput, Board, useAggregate, useList, usePerson, useToast, useWrite, WorkList } from "./index";
import type { Offering } from "./ui/contract";

// What the workshop's agent finds with find_parts beside the library's meta.ts (scripts/catalog.mjs writes both into
// ui/parts.json, core serves it at /service/ui/parts): the SDK's parts that frame a page and draw an app's records,
// which have no meta.ts of their own, and the data hooks. Each says how it is found as a meta.ts does (`Offering`:
// fits, notFor, needs, aliases, stage); ui/README.md, „Eine Komponente hinzufügen“. The examples are typed code:
// `npm run typecheck` checks them, the generator takes their source (`Example`: a component, as React's hook rules
// read it).

export type AppPart = Offering & {
  name: string;
  // German, one or two words, as meta.ts `title`
  title: string;
  group: "Rahmen" | "Listen" | "Eingabe" | "Daten";
  // completes „passt, wenn …“, as meta.ts `fits`
  fits: string;
  notFor?: string;
  // as meta.ts `aliases`
  aliases?: readonly string[];
  // how it is wired where its example does not show it, as meta.ts `use`
  use?: string;
  // a hook or a helper, not a component: find_parts shows its signature instead of props
  hook?: boolean;
  // at most six lines (scripts/catalog.mjs refuses more): a find_parts answer stays small
  Example: () => ReactElement | null;
};

export const appParts: AppPart[] = [
  {
    name: "PageGrid",
    title: "Seitenraster",
    group: "Rahmen",
    stage: "live",
    fits: "eine Seite gebaut wird: ein PageGrid um ihre PageParts, nichts darum",
    needs: [
      "Der Aufbau einer Seite aus Teilen in Spalten",
      "Ein Raster, in dem die Teile stehen",
      "Mehrere Teile nebeneinander und untereinander anordnen",
    ],
    Example: () => (
      <PageGrid>
        <PagePart id="offen" label="Offen" span={4}><WorkList id="offen" entity="vorgang" title="Offen" columns={["titel"]} /></PagePart>
        <PagePart id="alle" label="Alle" span={8} fill><List id="alle" entity="vorgang" columns={["titel", "status"]} /></PagePart>
      </PageGrid>
    ),
  },
  {
    name: "PagePart",
    title: "Seitenteil",
    aliases: ["Col", "Column"],
    group: "Rahmen",
    stage: "live",
    fits: "ein Teil seinen Platz auf der Seite bekommt: span 3 bis 12 von 12 Spalten, fill für die Liste der letzten Reihe",
    needs: [
      "Einem Teil seine Breite geben",
      "Ein Teil über die halbe Breite",
      "Die Liste füllt den Rest und scrollt in sich",
    ],
    Example: () => (
      <PagePart id="umsatz" label="Umsatz" span={6}>
        <BarChart title="Umsatz je Monat" rows={[]} x="group" y="sum_betrag" format="money" />
      </PagePart>
    ),
  },
  {
    name: "WorkList",
    title: "Arbeitsliste",
    group: "Listen",
    stage: "live",
    fits: "gezeigt wird, was gerade auf jemanden wartet: offen, fällig, überfällig, zu prüfen, bei mir",
    notFor: "alle Einträge zum Suchen und Filtern: dafür List",
    needs: [
      "Rechnungen, die bald fällig sind",
      "Was gerade auf mich wartet",
      "Überfällige Aufgaben, die erledigt werden müssen",
      "Offene Reklamationen, die zu prüfen sind",
    ],
    Example: () => {
      const me = usePerson();
      return <WorkList id="bei-mir" entity="vorgang" title="Bei mir" where={{ status: "offen", verantwortlich: me.id }} sort="faellig" columns={["titel", "faellig"]} empty="Nichts offen" />;
    },
  },
  {
    name: "List",
    title: "Liste",
    aliases: ["Table", "SimpleTable", "ListTable", "RecordList"],
    group: "Listen",
    stage: "live",
    fits: "alle Einträge auf ihrer Seite gesucht, nach Feldern und Schritten gefiltert und geöffnet werden",
    use: 'totals={["betrag"]} sums number fields under the list.',
    notFor: "die Schritte am Start einer App: dafür Overview, dessen Reihe über einer Liste derselben Einträge die Liste filtert; Zahlen, die erst im Code gerechnet werden: dafür DataTable",
    needs: [
      "Alle Lieferanten durchsuchen und filtern",
      "Eine Liste aller Geräte, aus der man einen öffnet",
      "Den ganzen Bestand nach Feldern filtern",
    ],
    Example: () => <List id="alle" entity="vorgang" columns={["titel", "status", "faellig"]} filters={["status"]} sort="faellig" totals={["betrag"]} />,
  },
  {
    name: "Board",
    title: "Tafel",
    aliases: ["Kanban", "KanbanBoard"],
    group: "Listen",
    stage: "live",
    fits: "Einträge nach ihrem Schritt in Spalten stehen und eine Karte zum nächsten Schritt gezogen wird",
    notFor: "viele Einträge mit vielen Feldern: dafür List",
    needs: [
      "Reklamationen nach Status in Spalten",
      "Eine Karte zum nächsten Schritt ziehen",
      "Kanban der Aufträge nach Phase",
    ],
    Example: () => <Board id="ablauf" entity="vorgang" groupBy="status" card={{ title: "titel", subtitle: "faellig" }} />,
  },
  {
    name: "Overview",
    title: "Überblick",
    group: "Listen",
    stage: "live",
    fits: "eine App startet: die Schritte ihrer wichtigsten Einträge mit Anzahl in einer Reihe, darunter, was wartet",
    notFor: "das Verschieben zwischen Schritten: dafür Board; das Durchsuchen aller Einträge: dafür List; eine einzelne Zahl ohne Schritte: dafür BigNumber",
    needs: [
      "Der Start der App: wie viele Einträge in jedem Schritt stehen",
      "Anträge je Status mit ihrer Anzahl in einer Reihe, darunter, was wartet",
      "Die Schritte der Aufträge auf einen Blick, ein Klick filtert die Liste",
    ],
    Example: () => (
      <Overview id="start" entity="vorgang" steps="status" sum="betrag"
        waiting={{ title: "Wartet auf dich", where: { status: "offen" }, columns: ["titel", "faellig"] }} />
    ),
  },
  {
    name: "Place",
    title: "Tabelle, Import",
    aliases: ["Import", "ImportBanner", "FileUpload"],
    group: "Listen",
    stage: "live",
    fits: "Einträge in eigenen Spalten wie eine Tabelle stehen (table) oder eine Datei geprüft und übernommen wird (import)",
    notFor: "einen eigenen Parser oder eine eigene Prüfung der Datei: dafür sorgt sie selbst, mit Spalten, Treffern und Fehlern",
    needs: [
      "Eine Excel-Datei hochladen und die Einträge übernehmen",
      "Daten aus einer CSV importieren",
      "Die Einträge wie in Excel in Zellen tippen und ändern, mit den Rechten der Person",
      "Einträge in festen Spalten als Tabelle, ohne Suche und Filter darüber",
    ],
    Example: () => (
      <>
        <Place id="tabelle" component="table" data={{ source: "vorgang", fields: ["titel", "betrag"], sort: "-betrag" }} />
        <Place id="import" component="import" data={{ source: "vorgang", key: "nummer" }} />
      </>
    ),
  },
  {
    name: "DownloadButton",
    title: "Herunterladen",
    group: "Listen",
    stage: "live",
    fits: "die Einträge als Datei (Excel, CSV) mitgenommen werden, im selben Teil über der Liste",
    needs: [
      "Die Einträge als Excel herunterladen",
      "Eine Liste als CSV exportieren",
      "Die Daten als Datei mitnehmen",
    ],
    Example: () => <DownloadButton entity="vorgang" />,
  },
  {
    name: "CreateBanner",
    title: "Anlegen",
    group: "Eingabe",
    stage: "live",
    fits: "ein neuer Eintrag angelegt wird: der eine Hauptknopf der Seite, über der Liste; auch zum Ablegen einer Datei",
    notFor: "Eingabefelder auf der Seite selbst",
    needs: [
      "Einen neuen Kunden anlegen",
      "Ein neuer Eintrag wird erfasst",
      "Der Hauptknopf zum Hinzufügen über der Liste",
    ],
    Example: () => <CreateBanner entity="vorgang" title="Vorgang anlegen" line="Titel und Frist eintragen." />,
  },
  {
    name: "Dialog",
    title: "Dialog",
    group: "Eingabe",
    stage: "live",
    fits: "ein kurzes Formular über der Seite ausgefüllt wird, geöffnet von einem Knopf",
    notFor: "ein langes Formular oder eine Änderung: dafür SideSheet",
    needs: [
      "Ein kurzes Formular in einem Fenster über der Seite",
      "Ein Popup mit wenigen Feldern",
      "Ein Knopf öffnet ein kleines Eingabefenster",
    ],
    Example: () => {
      const [open, setOpen] = useState(false);
      const write = useWrite();
      return open ? <Dialog title="Neue Notiz" onClose={() => setOpen(false)}>
        <Form submitLabel="Anlegen" onSubmit={async () => { await write.create("notiz", { titel: "…" }); }} onCancel={() => setOpen(false)}><TextInput label="Titel" value="" onChange={() => {}} /></Form>
      </Dialog> : <Button onClick={() => setOpen(true)}>Notiz</Button>;
    },
  },
  {
    name: "SideSheet",
    title: "Seitenblatt",
    group: "Eingabe",
    stage: "live",
    fits: "ein längeres Formular oder eine Änderung von rechts hereingleitet, wie ein geöffneter Eintrag",
    needs: [
      "Ein langes Formular, das von rechts hereingleitet",
      "Einen Eintrag in einem Seitenpanel bearbeiten",
      "Eine Änderung mit vielen Feldern",
    ],
    Example: () => {
      const write = useWrite();
      return <SideSheet title="Adresse ändern" line="Gilt ab sofort." onClose={() => {}}>
        <Form submitLabel="Speichern" onSubmit={async () => { await write.update("kunde", "k-1", { ort: "Kiel" }); }}><TextInput label="Ort" value="" onChange={() => {}} /></Form>
      </SideSheet>;
    },
  },
  {
    name: "useList",
    title: "Einträge lesen",
    aliases: ["useData", "useRecords", "useQuery", "useRows", "useEntries", "useRecordList", "useQueryRows", "useEntity", "getData"],
    group: "Daten",
    stage: "live",
    hook: true,
    fits: "die Einträge einer Entität im Code gebraucht werden, etwa für eine eigene Rechnung; 50 je Abruf, limit bis 200",
    notFor: "Summen je Monat oder Gruppe über alle Einträge: dafür useAggregate",
    needs: [
      "Die Einträge im Code lesen und selbst rechnen",
      "Zeilen einer Entität laden",
      "Daten für eine eigene Berechnung",
    ],
    Example: () => {
      // where: per field a value, or { ne, in, lt, lte, gt, gte, contains, null }; sums over all records: useAggregate
      const { data } = useList("vorgang", { where: { status: { ne: "erledigt" }, betrag: { gt: 0 } }, sort: "faellig", limit: 200 });
      // a person or a reference holds an id; its name comes with the row
      const wer = String(data?.items[0]?._refs?.mitarbeiter?.title ?? "");
      return <BigNumber title={`Als Nächstes: ${wer}`} value={data?.items.length ?? 0} />;
    },
  },
  {
    name: "useAggregate",
    title: "Summen",
    group: "Daten",
    stage: "live",
    hook: true,
    fits: "eine Summe oder Anzahl je Monat, Woche, Gruppe oder Feld über alle Einträge gebraucht wird, etwa für ein Diagramm",
    needs: [
      "Eine Summe je Monat über alle Einträge",
      "Die Anzahl je Gruppe für ein Diagramm",
      "Einträge zählen und gruppieren",
    ],
    Example: () => {
      // by a reference or person: `group` is its id, `title` its name (x="group" shows it); a date with period: one row a month
      const { data } = useAggregate("vorgang", { metrics: [{ op: "sum", field: "betrag" }], group_by: "kunde" });
      // without group_by: one row, the total of all
      const gesamt = Number(useAggregate("vorgang", { metrics: [{ op: "sum", field: "betrag" }] }).data?.[0]?.sum_betrag ?? 0);
      return <BarChart title={`Je Kunde, gesamt ${format.money(gesamt)}`} rows={data} x="group" y="sum_betrag" format="money" />;
    },
  },
  {
    name: "useWrite",
    title: "Schreiben",
    group: "Daten",
    stage: "live",
    hook: true,
    fits: "ein eigener Knopf oder ein eigenes Formular einen Eintrag anlegt, ändert oder löscht",
    notFor: "die Schritte eines Eintrags: das sind Aktionen aus edit_data, die Listen zeigen sie selbst",
    needs: [
      "Ein eigener Knopf speichert eine Änderung",
      "Einen Eintrag im Code ändern oder löschen",
      "Schreiben aus einem eigenen Formular",
    ],
    Example: () => {
      const write = useWrite();
      const toast = useToast();
      return <Button onClick={async () => { await write.update("vorgang", "v-1", { erledigt: true }); toast({ message: "Gespeichert" }); }}>Erledigt</Button>;
    },
  },
  {
    name: "format",
    title: "Formate",
    group: "Daten",
    stage: "live",
    hook: true,
    fits: "Geld, Zahlen, Tage oder Monate angezeigt werden: 1.234,50 €, 13.12.2026, Dezember 2026",
    needs: [
      "Geld als Euro anzeigen",
      "Ein Datum deutsch schreiben",
      "Beträge und Monate formatieren",
    ],
    Example: () => <span>{`${format.money(1234.5)} · ${format.date("2026-12-13")} · Ausgaben ${format.month()}`}</span>,
  },
];
