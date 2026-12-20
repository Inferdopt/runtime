import { useContext, useMemo } from "react";
import { useNavigate } from "react-router";
import type { CanvasScreen as CanvasSpec } from "../api";
import { CanvasFrame } from "../canvas/Canvas";
import { PlaceView } from "../canvas/places";
import { moduleSubpages } from "../lib/screens";
import { FramedName, screenPath, useOrg } from "../org";
import { ScreenHost } from "../sdk/host";
import { useNarrow } from "../ui/width";
import type { ScreenProps } from "./ModuleScreen";

// A page the workshop's agent put together (docs/SCREENS.md, "Canvas"): the app's canvas frame instead of the module's
// bar, its pages the module's canvas pages in the order of its navigation, the places reading through the SDK.
export function CanvasScreen({ module, name, screen }: ScreenProps<CanvasSpec>) {
  const { api, meta, root } = useOrg();
  const navigate = useNavigate();
  const narrow = useNarrow();
  const found = meta.modules[module];
  const title = found?.title ?? screen.title;
  const framedName = useContext(FramedName);
  const pages = moduleSubpages(meta, module).flatMap(({ screen: page, label }) => (found?.screens[page]?.kind === "canvas" ? [{ id: page, label }] : []));
  const place = useMemo(() => ({ api, meta, root, module, screen: name, width: window.innerWidth, narrow, go: (path: string) => void navigate(path) }), [api, meta, root, module, name, narrow, navigate]);
  return (
    <ScreenHost place={place}>
      <CanvasFrame
        title={title}
        framed={framedName === title}
        pages={pages}
        page={name}
        onPage={(page) => void navigate(screenPath(root, module, page))}
        places={screen.places}
        place={(spot, height) => <PlaceView place={screen.places.find((one) => one.id === spot.id)!} height={height} />}
      />
    </ScreenHost>
  );
}
