import type { CustomScreen as CustomScreenSpec } from "../api";
import { ModuleBar } from "./ModuleBar";
import { ModulePart } from "./ModulePart";
import type { ScreenProps } from "./ModuleScreen";

// A screen the module draws itself (docs/SCREENS.md): the whole area under the module's bar, inside the module's
// error boundary. `data-custom-screen` is where the browser look of a preview measures it.
export function CustomScreen({ module, name, screen, id }: ScreenProps<CustomScreenSpec>) {
  return (
    <>
      <ModuleBar module={module} screen={name} />
      <div data-custom-screen className="min-h-0 flex-1 overflow-auto">
        <ModulePart module={module} screen={name} component={screen.component} recordId={id} />
      </div>
    </>
  );
}
