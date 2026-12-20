import { Component, type ErrorInfo, type KeyboardEvent, type ReactNode } from "react";
import { copy } from "../copy";
import { messageOf } from "../api";
import { Button } from "./Button";
import { cn } from "./cn";

// A section is a bold title with a figure next to it over a hairline. No box around it.
export function SectionHead({ title, meta, action, className }: { title: string; meta?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex h-9 shrink-0 items-center gap-x-3 border-b border-hairline touch:h-11", className)}>
      <h2 className="truncate text-body font-semibold text-ink">{title}</h2>
      {meta !== undefined && meta !== null && <span className="shrink-0 text-small text-ink-muted">{meta}</span>}
      {action && <span className="ml-auto flex shrink-0 items-center gap-3">{action}</span>}
    </div>
  );
}

export type TabItem<T extends string> = { value: T; label: string; count?: number };

export function Tabs<T extends string>({ label, tabs, value, onChange, trailing }: { label: string; tabs: TabItem<T>[]; value: T; onChange: (value: T) => void; trailing?: ReactNode }) {
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = tabs[(tabs.findIndex((tab) => tab.value === value) + step + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.value);
    event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-tab="${next.value}"]`)?.focus();
  };
  return (
    <div className="flex h-10 shrink-0 items-center gap-6 border-b border-hairline touch:h-12 narrow:gap-3">
      <div role="tablist" aria-label={label} className="fade-edges flex h-full min-w-0 gap-6 overflow-x-auto overflow-y-hidden [scrollbar-width:none] narrow:gap-5">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            data-tab={tab.value}
            data-browse
            aria-selected={tab.value === value}
            tabIndex={tab.value === value ? 0 : -1}
            onClick={() => onChange(tab.value)}
            onKeyDown={onKeyDown}
            className={cn("-mb-px flex h-full items-center gap-1.5 border-b-2 text-body font-semibold whitespace-nowrap transition-colors duration-100", tab.value === value ? "border-action text-ink" : "border-transparent text-ink-muted hover:text-ink")}
          >
            {tab.label}
            {tab.count !== undefined && <span className="text-small font-normal text-ink-muted">{tab.count}</span>}
          </button>
        ))}
      </div>
      {trailing && <div className="ml-auto flex shrink-0 items-center gap-3">{trailing}</div>}
    </div>
  );
}

// A calm sentence in the middle of an otherwise empty area: nothing here yet, could not load, not running.
export function Notice({ title, text, action, className }: { title: string; text?: string; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-40 flex-1 flex-col items-center justify-center gap-1 px-6 text-center", className)}>
      <p className="text-prose font-medium text-ink">{title}</p>
      {text && <p className="max-w-md text-body text-ink-muted">{text}</p>}
      {action && <div className="mt-3 flex items-center gap-3">{action}</div>}
    </div>
  );
}

export function LoadProblem({ error, onRetry, className }: { error: unknown; onRetry: () => void; className?: string }) {
  return (
    <Notice
      className={className}
      title={copy.errors.load}
      text={messageOf(error)}
      action={
        <Button size="sm" onClick={onRetry}>
          {copy.errors.retry}
        </Button>
      }
    />
  );
}

export function SkeletonRows({ rows, className }: { rows: number; className?: string }) {
  return (
    <div aria-busy aria-label={copy.frame.loading} className={cn("flex flex-col", className)}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex h-11 items-center border-b border-hairline">
          <span className="shimmer h-3 rounded-full" style={{ width: `${28 + ((index * 17) % 40)}%` }} />
        </div>
      ))}
    </div>
  );
}

type BoundaryProps = { resetKey: string; head?: ReactNode; children: ReactNode };
type BoundaryState = { failed: boolean; resetKey: string };

// A screen that fails to draw says so in its own place; the frame and the other modules keep working.
export class ScreenBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { failed: false, resetKey: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("A screen failed to draw", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <>
        {this.props.head}
        <Notice
          title={copy.module.crashed}
          action={
            <Button size="sm" onClick={() => this.setState({ failed: false })}>
              {copy.errors.retry}
            </Button>
          }
        />
      </>
    );
  }
}
