import { createContext, useContext, useId, type ReactNode } from "react";
import { cn } from "../../../ui/cn";
import { GhostContext, useGhost } from "../basics";
import { Info } from "../info/Info";

export type FieldProps = {
  // what the field is called, one to three words („Kunde“, „Beginn“)
  label: string;
  // how to fill it in or what it is for: behind an (i), never under the field
  info?: string;
  // what is wrong with what was entered, one sentence; shown under the field in the status red
  error?: string | null;
  // the label only for screen readers, for a filter in a row of controls
  hideLabel?: boolean;
  // the control or the value it names: an input, or `Value`/`Text` for a field that is only read
  children: ReactNode;
  // label and control as grey shapes
  ghost?: boolean;
};

// What the inputs of the library share: a label, an (i), an error and the ghost, so each input takes these too.
export type FieldOwn = Omit<FieldProps, "children">;

// The control inside a field finds its label and its error by these.
const FieldContext = createContext<{ id?: string; errorId?: string; invalid: boolean }>({ invalid: false });
export const useField = () => useContext(FieldContext);

// A label over its control or value, the (i) beside it, the problem under it (designlinie 12, „Formularteile“).
export function Field({ label, info, error, hideLabel = false, children, ghost: asked }: FieldProps) {
  const ghost = useGhost(asked);
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div data-ghost={ghost || undefined} className="flex min-w-0 flex-col gap-1.5">
      <div className={cn("flex min-h-5 min-w-0 items-center gap-1", hideLabel && "sr-only")}>
        {/* a field's name is a shade darker than a read value's label, so a form reads from name to name */}
        <label htmlFor={id} className="min-w-0 truncate text-small font-medium text-(--ui-text)" title={ghost ? undefined : label}>
          <span className={cn(ghost && "ui-ghost-text")}>{label}</span>
        </label>
        {info && !ghost && <Info text={info} />}
      </div>
      <FieldContext.Provider value={{ id, errorId: error ? errorId : undefined, invalid: Boolean(error) }}>
        <GhostContext.Provider value={ghost}>{children}</GhostContext.Provider>
      </FieldContext.Provider>
      {error && !ghost && (
        <p id={errorId} role="alert" className="text-small text-(--ui-bad)">
          {error}
        </p>
      )}
    </div>
  );
}
