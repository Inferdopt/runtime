import { useState, type ReactNode } from "react";
import { cn } from "../../ui/cn";
import { cutTitle, GhostContext, InHead, InText, TITLE_LONGEST, useGhost } from "./basics";
import { Info } from "./info/Info";
import { CARD, COUNT, EMPTY, LINE } from "./style";
import { Title } from "./title/Title";

export type CardProps = {
  // one to four words („Umsatz je Monat“), no subtitle
  title: string;
  // how many there are, grey beside the title („Warten auf dich 3“), as a table's or a board column's head has it
  count?: number;
  // the line under the title that says the point („Dez 2026: 41.280 €“), on a second line where the card is narrow,
  // never cut; components write it themselves
  statement?: ReactNode;
  // what a reader may want explained (where the figures come from, what a colour means): behind an (i), never on screen
  info?: string;
  // at most one thing right in the head: a `Badge` (a comparison) or, in a view, one `Button`
  action?: ReactNode;
  // the card as a ghost: title and statement as grey boxes of their size, no (i); the parts inside turn grey with it
  ghost?: boolean;
  // what the card shows: a component's picture, or basic parts (`Stack`, `Field`, `Value` …)
  children?: ReactNode;
};

// The frame every component stands in (ported from feat/app-ui-kit `blocks/ChartCard.tsx`): a white card, its title,
// the statement and an (i) when there is more to say, the picture filling the rest. The states a component can be in
// are drawn here, in one place: as a ghost (before its data, or while it loads) the words turn into grey boxes of the
// same size; when the data comes, the picture fades in where the ghost stood.
export function Card({ title, count, statement, info: given, action, ghost: asked, children }: CardProps) {
  const ghost = useGhost(asked);
  const [shown, whole] = cutTitle(title, TITLE_LONGEST.card);
  const info = [whole, given].filter(Boolean).join(" – ") || undefined;
  // set during the render that sees the change, so the first real picture after a ghost fades in
  const [wasGhost, setWasGhost] = useState(ghost);
  if (ghost && !wasGhost) setWasGhost(true);
  return (
    <section className={CARD} aria-label={title} aria-busy={ghost || undefined} data-ghost={ghost || undefined}>
      <header className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <Title ghost={ghost}>{shown}</Title>
            {count !== undefined && !ghost && <span className={COUNT}>{count.toLocaleString("de-DE")}</span>}
          </div>
          {statement !== undefined && (
            <p className={cn(LINE, "min-h-[1.4em] min-w-0 wrap-break-word")}>{ghost ? <span className="ui-ghost-text inline-block w-40 max-w-full">&nbsp;</span> : <InText.Provider value>{statement}</InText.Provider>}</p>
          )}
        </div>
        {info && !ghost && <Info text={info} />}
        {action && (
          <span className="-my-1 flex max-w-[60%] min-w-0 shrink-0 items-center">
            <GhostContext.Provider value={ghost}>
              <InHead.Provider value>{action}</InHead.Provider>
            </GhostContext.Provider>
          </span>
        )}
      </header>
      <div key={ghost ? "ghost" : "real"} className={cn("mt-3 flex min-h-0 min-w-0 flex-1 flex-col narrow:mt-2", wasGhost && !ghost && "ui-fade-in")}>
        <GhostContext.Provider value={ghost}>{children}</GhostContext.Provider>
      </div>
    </section>
  );
}

// A sentence where the picture would be, when there is nothing to draw.
export function Empty({ text = "Noch keine Einträge", height }: { text?: string; height?: number }) {
  return (
    <p className={cn(EMPTY, "grid flex-1 place-items-center")} style={{ minHeight: height }}>
      {text}
    </p>
  );
}
