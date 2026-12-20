import { RecordScreen } from "../screens/RecordScreen";
import { Panel } from "./Panel";
import { placeOf, useHost } from "./host";

export type RecordViewProps = {
  // the module's entity, or another's as `module.entity`
  entity: string;
  // the record shown; without one nothing is drawn
  id: string | null | undefined;
  // X, Esc or a click beside the panel
  onClose: () => void;
};

// A record opened from a page written as code, as the shell's record view (screens/RecordScreen.tsx): its fields,
// what may be done with it as buttons named by the app („Genehmigen“), only those it allows now, its history. It
// slides in from the right over the page, which keeps its width; on a phone it takes the whole screen.
export function RecordView({ entity, id, onClose }: RecordViewProps) {
  const host = useHost();
  const [module, name] = placeOf(host.module, entity);
  const found = host.meta.modules[module];
  const shown = found?.entities[name];
  const spec = shown?.record_screen ? found?.screens[shown.record_screen] : undefined;
  if (!id || !shown?.record_screen || spec?.kind !== "record") return null;
  return (
    <Panel label={shown.label.one} onClose={onClose} mark="record">
      <RecordScreen key={`${module}.${name}:${id}`} module={module} name={shown.record_screen} screen={spec} id={id} beside={{ close: onClose, onChanged: host.changed, roomy: true }} />
    </Panel>
  );
}
