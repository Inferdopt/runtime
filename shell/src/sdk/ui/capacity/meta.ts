import { defineComponent } from "../contract";
import { CapacityGrid } from "./CapacityGrid";

// The weeks KW 50 2026 to KW 8 2027 and the hours planned per fitter and week („–“: nothing planned).
const WEEKS = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"];
const HOURS: [string, number, (number | null)[]][] = [
  ["Clara Neumann", 40, [40, 38, 36, 30, 40, 42, 24, null, 32, 40, 36, null]],
  ["Emil Vogt", 38, [34, 38, 20, null, null, 16, 30, 36, 38, 30, 24, null]],
  ["Ida Lorenz", 40, [46, 48, 40, 36, 28, 40, 40, 32, null, 20, 40, null]],
  ["Jonas Richter", 40, [24, 32, 38, 40, 40, 36, 20, 24, 30, null, null, null]],
  ["Merle Schuster", 30, [28, 24, 30, 34, 30, null, null, 12, 24, 30, 28, null]],
  ["Ole Hansen", 40, [null, 8, 20, 32, 36, 40, 44, 40, 38, 40, 32, null]],
];

export const capacity = defineComponent({
  id: "capacity",
  name: "CapacityGrid",
  title: "Auslastungsraster",
  fits: "geplante Mengen je Person, Maschine oder Ort und Woche gegen ihre Grenze gelesen und eingetragen werden",
  needs: [
    "Auslastung der Monteure je Woche",
    "Geplante Stunden je Person gegen ihre Kapazität",
    "Einsatzplanung der Maschinen nach Woche",
  ],
  group: "Ansichten",
  height: 9,
  stage: "live",
  wide: true,
  source: "module-platform shell, screens/GridScreen.tsx + lib/grid.ts",
  component: CapacityGrid,
  // useList("einsatz", { where: { woche: { gte: "2026-12-07" } } }).data?.items, written back with useWrite()
  example: {
    title: "Einsatzplanung",
    row: "monteur",
    column: "woche",
    value: "stunden",
    columns: WEEKS,
    current: "2026-12-07",
    limit: Object.fromEntries(HOURS.map(([name, limit]) => [name, limit])),
    onChange: () => undefined,
    info: "Geplante Stunden aus den Einsätzen, je Monteur und Woche.",
    rows: HOURS.flatMap(([monteur, , hours]) => hours.flatMap((stunden, at) => (stunden === null ? [] : [{ monteur, woche: WEEKS[at], stunden }]))),
  },
});
