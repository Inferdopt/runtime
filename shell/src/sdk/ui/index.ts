// The component library of @inferdopt/ui (README.md). One line per component, under its group, in the order of the
// catalog; sdk/index.ts passes all of it on.

export { Card, type CardProps } from "./Card";
export type { Format, Row as DataRow, Tone } from "./style";
export type { Stage } from "./contract";
// the tokens (README.md, „Tokens“); theme.css is the same as a Tailwind theme
export { default as designTokens } from "./tokens.json";

// Grundteile
export { Stack, type StackProps } from "./stack/Stack";
export { Row, type RowProps } from "./row/Row";
export { Grid, type GridProps } from "./grid/Grid";
export { Page, type PageProps } from "./page/Page";
export { Section, type SectionProps } from "./section/Section";
export { Title, type TitleProps } from "./title/Title";
export { Text, type TextProps } from "./text/Text";
export { Label, type LabelProps } from "./label/Label";
export { Value, type ValueProps } from "./value/Value";
export { Badge, type BadgeProps } from "./badge/Badge";
export { StatusMark, type StatusMarkProps } from "./status-mark/StatusMark";
export { Avatar, type AvatarProps } from "./avatar/Avatar";
export { Icon, type IconProps } from "./icon/Icon";
export { Divider, type DividerProps } from "./divider/Divider";
export { Info, type InfoProps } from "./info/Info";
export { Button, type ButtonProps } from "./button/Button";
export { Segmented, type SegmentedProps } from "./segmented/Segmented";
export { Tabs, type TabsProps } from "./tabs/Tabs";
export { Banner, type BannerProps } from "./banner/Banner";
export { EmptyState, type EmptyStateProps } from "./empty-state/EmptyState";
export { Confirm, type ConfirmProps } from "./confirm/Confirm";
export { Field, type FieldProps } from "./field/Field";
export { TextInput, type TextInputProps } from "./text-input/TextInput";
export { NumberInput, type NumberInputProps } from "./number-input/NumberInput";
export { DateInput, type DateInputProps } from "./date-input/DateInput";
export { Select, type SelectProps } from "./select/Select";
export { ChoiceInput, type ChoiceInputProps } from "./choice-input/ChoiceInput";
export { Checkbox, type CheckboxProps } from "./checkbox/Checkbox";
export { Toggle, type ToggleProps } from "./toggle/Toggle";
export { Form, type FormProps } from "./form/Form";
export { VoiceRecorder, type VoiceRecorderProps, type VoiceRecording } from "./voice-recorder/VoiceRecorder";
export { FileImport, type FileImportProps } from "./import/FileImport";

// Diagramme
export { BarChart, type BarChartProps } from "./bar/BarChart";
export { LineChart, type LineChartProps } from "./line/LineChart";
export { AreaChart, type AreaChartProps } from "./area/AreaChart";
export { ComboChart, type ComboChartProps } from "./combo/ComboChart";
export { MainChart, type MainChartProps } from "./main/MainChart";
export { StackedChart, type StackedChartProps } from "./stacked/StackedChart";
export { Histogram, type HistogramProps } from "./histogram/Histogram";
export { WaterfallChart, type WaterfallChartProps } from "./waterfall/WaterfallChart";
export { ScatterPlot, type ScatterPlotProps } from "./scatter/ScatterPlot";
export { Donut, type DonutChartProps, type DonutProps } from "./donut/Donut";
export { Funnel, type FunnelChartProps, type FunnelProps } from "./funnel/Funnel";
export { Ranking, type RankingChartProps, type RankingProps } from "./ranking/Ranking";
export { Treemap, type TreemapChartProps, type TreemapProps } from "./treemap/Treemap";
export { Heatmap, type HeatmapChartProps, type HeatmapProps } from "./heatmap/Heatmap";
export { GanttChart, type GanttChartProps } from "./gantt/GanttChart";
export { SankeyChart, type SankeyChartProps } from "./sankey/SankeyChart";
export { RadarChart, type RadarChartProps } from "./radar/RadarChart";

// Kennzahlen
export { BigNumber, type BigNumberProps } from "./figure/BigNumber";

// Ansichten
export { CapacityGrid, type CapacityGridProps } from "./capacity/CapacityGrid";
export { DataTable } from "./table/DataTable";
export type { DataTableProps, RowAction, TableColumn as DataTableColumn, TableRights as DataTableRights, Role as TableRole } from "./table/types";
export { suggestRights } from "./table/roles";
export { RoleView, type RoleViewProps } from "./role-view/RoleView";
export { GeoMap, type GeoMapProps } from "./map/GeoMap";
/** @deprecated the table's placeholder: draw a `DataTable` */
export { RecordTable, type RecordTableColumn, type RecordTableProps } from "./table/RecordTable";

// Teile
export { RoleMatrix, type RoleMatrixProps } from "./role-matrix/RoleMatrix";
