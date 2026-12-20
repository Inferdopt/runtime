import { CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "../../../ui/cn";
import { JUDGED, useGhost } from "../basics";

export type BannerProps = {
  // one sentence („Der Kunde bekommt dadurch keine Mail.“)
  text: string;
  // the first words in bold, when they say it all („Gespeichert.“)
  lead?: string;
  // info: the system says something (light blue); success: it worked; warning: something needs a look. Default: `info`
  tone?: "info" | "success" | "warning";
  // a grey strip of its size
  ghost?: boolean;
};

const TONES = {
  info: { look: "bg-(--ui-info-soft) text-(--ui-ramp-4)", Symbol: Info },
  success: { look: JUDGED.good, Symbol: CircleCheck },
  warning: { look: JUDGED.warn, Symbol: TriangleAlert },
};

// A note in the flow of a page or a form: a symbol and a sentence on a tint, 8 px corners (designlinie 13).
export function Banner({ text, lead, tone = "info", ghost: asked }: BannerProps) {
  const ghost = useGhost(asked);
  const { look, Symbol } = TONES[tone];
  return (
    <div role="status" data-ghost={ghost || undefined} className={cn("flex min-w-0 items-start gap-2.5 rounded-control px-3 py-2.5 text-small", ghost ? "ui-ghost text-transparent" : look)}>
      <Symbol className={cn("mt-px size-4 shrink-0", ghost && "invisible")} strokeWidth={1.75} aria-hidden />
      <p className="min-w-0 wrap-break-word">
        {lead && <b className="font-semibold">{`${lead} `}</b>}
        {text}
      </p>
    </div>
  );
}
