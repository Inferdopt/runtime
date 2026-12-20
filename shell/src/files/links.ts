import { useEffect, useState } from "react";
import type { Api } from "../api";

// A link for an address the browser opens by itself (an image, a file in a new tab): there while it holds, taken
// again before it runs out, so that what is on the screen can always be clicked. null until the first one is there.
export function useLink(api: Pick<Api, "link">, path: string | null): string | null {
  const [url, setUrl] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = () =>
      api.link(path).then(
        (found) => {
          if (gone) return;
          setUrl({ path, url: found.url });
          timer = setTimeout(take, Math.max(found.until - Date.now() - 20_000, 5_000));
        },
        () => undefined,
      );
    void take();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [api, path]);
  return url && url.path === path ? url.url : null;
}

// Saves what the link sends under the name the runtime gives it, without leaving the app.
export async function download(api: Pick<Api, "link">, path: string): Promise<void> {
  const { url } = await api.link(path);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "";
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

export const isPhoto = (mime: string) => mime === "image/jpeg" || mime === "image/png";
export const isPage = (mime: string) => mime === "application/pdf";
