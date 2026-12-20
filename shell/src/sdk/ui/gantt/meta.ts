import { defineComponent } from "../contract";
import { GanttChart } from "./GanttChart";

export const gantt = defineComponent({
  id: "gantt",
  name: "GanttChart",
  title: "Gantt",
  aliases: ["Timeline", "Calendar"],
  fits: "Dinge mit Anfang und Ende geplant werden, etwa Bauphasen, Projekte oder Urlaube, und zählt, was gerade läuft",
  notFor: "Termine ohne Dauer: dafür eine List nach Datum",
  needs: [
    "Projekte mit Anfang und Ende im Zeitplan",
    "Urlaube der Mitarbeiter im Kalender",
    "Bauphasen planen und sehen, was sich überschneidet",
    "Termine mit Dauer im Kalender: wer oder was wann belegt ist",
    "Ein Belegungsplan: welche Räume in welchen Wochen belegt sind",
  ],
  group: "Diagramme",
  height: 5,
  stage: "live",
  source: "module-platform feat/app-ui-kit, components/core/gantt/Gantt.tsx",
  component: GanttChart,
  // useList("phase").data?.items; onMove: (row, beginn, ende) => useWrite().update("phase", String(row.id), { beginn, ende })
  example: {
    title: "Bauphasen",
    start: "beginn",
    end: "ende",
    label: "_title",
    group: "baustelle",
    info: "Die Phasen der laufenden Baustellen, eine Zeile je Baustelle.",
    rows: [
      { id: "p1", _title: "Rohbau", baustelle: "Neubau Musterstraße 4", beginn: "2026-11-02", ende: "2026-11-27" },
      { id: "p2", _title: "Fenster", baustelle: "Neubau Musterstraße 4", beginn: "2026-12-01", ende: "2026-12-14" },
      { id: "p3", _title: "Innenausbau", baustelle: "Neubau Musterstraße 4", beginn: "2026-12-15", ende: "2027-01-22" },
      { id: "p4", _title: "Abriss", baustelle: "Sanierung Musterweg 12", beginn: "2026-11-09", ende: "2026-11-18" },
      { id: "p5", _title: "Leitungen", baustelle: "Sanierung Musterweg 12", beginn: "2026-11-19", ende: "2026-12-11" },
      { id: "p6", _title: "Estrich", baustelle: "Sanierung Musterweg 12", beginn: "2026-12-14", ende: "2026-12-23" },
      { id: "p7", _title: "Gerüst", baustelle: "Umbau Musterplatz 7", beginn: "2026-12-07", ende: "2026-12-11" },
      { id: "p8", _title: "Dach", baustelle: "Umbau Musterplatz 7", beginn: "2026-12-14", ende: "2027-01-08" },
      { id: "p9", _title: "Elektrik", baustelle: "Neubau Musterstraße 4", beginn: "2027-01-11", ende: "2027-01-29" },
    ],
  },
});
