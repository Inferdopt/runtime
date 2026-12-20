import type { CatalogEntry } from "./contract";

// Every component of the library with what it is for, how far it is and an example: the one list the workshop's
// agent reads to choose, and the gallery draws (README.md). One import and one entry per component, under its group.

// Grundteile
import { stack } from "./stack/meta";
import { row } from "./row/meta";
import { grid } from "./grid/meta";
import { page } from "./page/meta";
import { section } from "./section/meta";
import { title } from "./title/meta";
import { text } from "./text/meta";
import { label } from "./label/meta";
import { value } from "./value/meta";
import { badge } from "./badge/meta";
import { statusMark } from "./status-mark/meta";
import { avatar } from "./avatar/meta";
import { icon } from "./icon/meta";
import { divider } from "./divider/meta";
import { info } from "./info/meta";
import { button } from "./button/meta";
import { segmented } from "./segmented/meta";
import { tabs } from "./tabs/meta";
import { banner } from "./banner/meta";
import { emptyState } from "./empty-state/meta";
import { confirm } from "./confirm/meta";
import { field } from "./field/meta";
import { textInput } from "./text-input/meta";
import { numberInput } from "./number-input/meta";
import { dateInput } from "./date-input/meta";
import { select } from "./select/meta";
import { choiceInput } from "./choice-input/meta";
import { checkbox } from "./checkbox/meta";
import { toggle } from "./toggle/meta";
import { form } from "./form/meta";
import { voiceRecorder } from "./voice-recorder/meta";
import { fileImport } from "./import/meta";
import { card } from "./card/meta";

// Diagramme
import { bar } from "./bar/meta";
import { line } from "./line/meta";
import { area } from "./area/meta";
import { combo } from "./combo/meta";
import { main } from "./main/meta";
import { stacked } from "./stacked/meta";
import { histogram } from "./histogram/meta";
import { waterfall } from "./waterfall/meta";
import { scatter } from "./scatter/meta";
import { donut } from "./donut/meta";
import { funnel } from "./funnel/meta";
import { ranking } from "./ranking/meta";
import { treemap } from "./treemap/meta";
import { heatmap } from "./heatmap/meta";
import { gantt } from "./gantt/meta";
import { sankey } from "./sankey/meta";
import { radar } from "./radar/meta";

// Kennzahlen
import { figure } from "./figure/meta";

// Ansichten
import { capacity } from "./capacity/meta";
import { table } from "./table/meta";
import { roleView } from "./role-view/meta";
import { map } from "./map/meta";

// Teile
import { roleMatrix } from "./role-matrix/meta";

export const catalog: CatalogEntry[] = [
  // Grundteile
  stack,
  row,
  grid,
  page,
  section,
  title,
  text,
  label,
  value,
  badge,
  statusMark,
  avatar,
  icon,
  divider,
  info,
  button,
  segmented,
  tabs,
  banner,
  emptyState,
  confirm,
  field,
  textInput,
  numberInput,
  dateInput,
  select,
  choiceInput,
  checkbox,
  toggle,
  form,
  voiceRecorder,
  fileImport,
  card,
  // Diagramme
  bar,
  line,
  area,
  combo,
  main,
  stacked,
  histogram,
  waterfall,
  scatter,
  donut,
  funnel,
  ranking,
  treemap,
  heatmap,
  gantt,
  sankey,
  radar,
  // Kennzahlen
  figure,
  // Ansichten
  capacity,
  table,
  roleView,
  map,
  // Teile
  roleMatrix,
];
