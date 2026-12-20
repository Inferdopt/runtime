import { useEffect, useRef, useState } from "react";
import { copy } from "../copy";
import { scaleOf, seriesColour, type Drawn } from "../lib/charts";
import { textWidth } from "../lib/measure";
import { cn } from "../ui/cn";

// a label under the bars needs this much room to be read; where they stand closer, only every second (third …) shows
const LABEL_PX = 72;
// a bar's place is at most this wide: a few bars stand together instead of far apart over a wide page
const SLOT_PX = 128;
// a bar is at most this wide, its figure written above it in this size
const BAR_PX = 40;
const FIGURE_PX = 11;
// the scale's figures stand left of the bars in a strip this wide at most
const SCALE_PX = 72;

// a figure from this size on is written whole: its decimals say nothing at a glance
const WHOLE_FROM = 10;

// A figure of the scale or above a bar: from ten on whole, without cents („4.000 €“); a small one (0,5 Tage) as it is.
export function whole(format: (value: number) => string, value: number): string {
  return format(Math.abs(value) >= WHOLE_FROM ? Math.round(value) : value).replace(/,00(?=\D*$)/, "");
}

// Every how many bars a label is written so that each one written can be read whole.
export function labelStep(labels: number, width: number): number {
  if (labels === 0 || width <= 0) return 1;
  return Math.max(1, Math.ceil((labels * LABEL_PX) / width));
}

// Bars or a line on one scale up to `top`, below zero down to the lowest figure with a line where zero stands; each
// series in the palette's colour of its place. The scale's figures stand at its top, half and zero; a bar's figure
// stands above it where it fits, else on hover and, for a finger, when its column is tapped: then it stands above
// the chart with its label. A few bars keep together at the left instead of spreading over a wide page.
export function Chart({ drawn, kind, format, className }: { drawn: Drawn; kind: "bar" | "line"; format: (value: number) => string; className?: string }) {
  const { labels, series, top } = drawn;
  const { y, negative, bottom } = scaleOf(series.flatMap((one) => one.values), top);
  const box = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const ticks = [top, (top + bottom) / 2, ...(negative ? [0] : []), bottom].filter((tick, at, all) => all.indexOf(tick) === at);
  const scale = Math.min(SCALE_PX, Math.ceil(Math.max(...ticks.map((tick) => textWidth(whole(format, tick), FIGURE_PX)))) + 8);
  const plot = Math.min(Math.max(0, width - scale), labels.length * SLOT_PX);
  const slot = labels.length > 0 ? plot / labels.length : 0;
  const step = labelStep(labels.length, plot);
  // the figures above the bars, where every one of them fits into its bar's share of the place
  const room = slot / Math.max(1, series.length) - 4;
  const figured = kind === "bar" && series.every((one) => one.values.every((value) => textWidth(whole(format, value), FIGURE_PX, 500) <= room));
  const figures = (at: number) => series.map((one) => `${series.length > 1 ? `${one.label} ` : ""}${format(one.values[at] ?? 0)}`).join(" · ");
  return (
    <figure ref={box} className={cn("flex min-h-0 flex-col", className)}>
      {(series.length > 1 || picked !== null) && (
        <figcaption className="mb-2 flex min-h-[18px] flex-wrap gap-x-4 text-meta text-ink-muted">
          {picked !== null ? (
            <span className="text-ink">
              {labels[picked]}: {figures(picked)}
            </span>
          ) : (
            series.map((one, index) => (
              <span key={one.key} className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: seriesColour(index) }} aria-hidden />
                {one.label}
              </span>
            ))
          )}
        </figcaption>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative shrink-0" style={{ width: scale }} aria-hidden>
          <div className="absolute inset-x-0 top-5 bottom-0">
            {ticks.map((tick) => (
              <span key={tick} className="absolute right-2 -translate-y-1/2 text-[11px] whitespace-nowrap text-ink-faint tabular-nums" style={{ top: `${y(tick)}%` }}>
                {whole(format, tick)}
              </span>
            ))}
          </div>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col" style={{ maxWidth: plot || undefined }}>
          <div className="relative min-h-0 flex-1 border-b border-line-strong">
            <div className="absolute inset-x-0 top-5 bottom-0">
              {ticks.map((tick) => (tick === bottom && !negative) || tick === 0 ? null : <span key={tick} className="absolute inset-x-0 border-t border-dashed border-line-soft" style={{ top: `${y(tick)}%` }} aria-hidden />)}
              {negative && <span className="absolute inset-x-0 border-t border-line-strong" style={{ top: `${y(0)}%` }} aria-hidden />}
              {kind === "line" ? (
                <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={series.map((one) => one.label).join(", ")}>
                  {series.map((one, index) => (
                    <polyline
                      key={one.key}
                      fill="none"
                      stroke={seriesColour(index)}
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                      points={one.values.map((value, at) => `${((at + 0.5) / Math.max(1, labels.length)) * 100},${y(value)}`).join(" ")}
                    />
                  ))}
                </svg>
              ) : (
                <div className="absolute inset-0 flex">
                  {labels.map((label, at) => (
                    <div key={`${label}-${at}`} className="relative min-w-0 flex-1">
                      <div className="absolute inset-x-[12%] inset-y-0 flex justify-center gap-0.5">
                        {series.map((one, index) => {
                          const value = one.values[at] ?? 0;
                          return (
                            <div key={one.key} className="relative w-full" style={{ maxWidth: BAR_PX }}>
                              <div
                                title={`${label}: ${format(value)}`}
                                aria-label={`${one.label}, ${label}: ${format(value)}`}
                                className={cn("absolute inset-x-0 transition-opacity duration-150", value < 0 ? "rounded-b-[3px]" : "rounded-t-[3px]", picked !== null && picked !== at && "opacity-40")}
                                style={{ top: `${Math.min(y(value), y(0))}%`, height: `${Math.abs(y(0) - y(value))}%`, background: seriesColour(index) }}
                              />
                              {figured && value !== 0 && (
                                <span className="absolute left-1/2 -translate-x-1/2 -translate-y-full pb-0.5 text-[11px] font-medium whitespace-nowrap text-ink-body" style={{ top: `${Math.min(y(value), y(0))}%` }} aria-hidden>
                                  {whole(format, value)}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="absolute inset-x-0 top-5 bottom-0 flex">
              {labels.map((label, at) => (
                <button key={`${label}-${at}`} type="button" aria-label={copy.chart.show(label)} aria-pressed={picked === at} onClick={() => setPicked(picked === at ? null : at)} className="min-w-0 flex-1 outline-offset-[-2px]" />
              ))}
            </div>
          </div>
          <div className="flex pt-1.5">
            {labels.map((label, at) => (
              // a label written stands centred under its bar and may use the room of the unwritten ones beside it; a long
              // one takes a second line before it is cut
              <span key={`${label}-${at}`} title={label} className={cn("min-w-0 flex-1 px-0.5 text-center text-meta leading-tight text-ink-muted", step > 1 ? "whitespace-nowrap" : "line-clamp-2 break-words")}>
                {at % step === 0 ? label : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}
