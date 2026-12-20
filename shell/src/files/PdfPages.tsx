import { useEffect, useRef, useState } from "react";
import { copy } from "../copy";
import { cn } from "../ui/cn";

// Browsers show no PDF inside the platform's sandboxed frame, so the shell draws its pages itself (pdf.js, loaded
// only when a PDF is shown), each page as wide as the room it gets.
export async function pdfjs() {
  const [library, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  library.GlobalWorkerOptions.workerSrc = worker.default;
  return library;
}

// `url`: where the PDF is, or its bytes (a preview no address holds; the page's rules let pdf.js fetch no `data:`).
export function PdfPages({ url, className, label }: { url: string | Uint8Array; className?: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let gone = false;
    let release = () => {};
    setState("loading");
    void (async () => {
      try {
        const library = await pdfjs();
        // pdf.js takes the bytes it is given away, so it gets a copy
        const task = library.getDocument(typeof url === "string" ? { url, useSystemFonts: true } : { data: url.slice(), useSystemFonts: true });
        release = () => void task.destroy();
        const document = await task.promise;
        const width = element.clientWidth || 800;
        const pages = await Promise.all(Array.from({ length: document.numPages }, (_, index) => document.getPage(index + 1)));
        if (gone) return;
        element.replaceChildren();
        for (const page of pages) {
          const scale = width / page.getViewport({ scale: 1 }).width;
          const viewport = page.getViewport({ scale: scale * window.devicePixelRatio });
          const canvas = window.document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = "100%";
          canvas.className = "block rounded-inner bg-white shadow-sm";
          element.append(canvas);
          await page.render({ canvas, viewport }).promise;
        }
        if (!gone) setState("shown");
      } catch {
        if (!gone) setState("failed");
      }
    })();
    return () => {
      gone = true;
      release();
    };
  }, [url]);

  return (
    <div className={cn("relative", className)} aria-label={label} role="document">
      <div ref={box} className="flex flex-col gap-4" />
      {state !== "shown" && <p className="py-8 text-center text-small text-ink-muted">{state === "loading" ? copy.files.pdfLoading : copy.files.pdfFailed}</p>}
    </div>
  );
}
