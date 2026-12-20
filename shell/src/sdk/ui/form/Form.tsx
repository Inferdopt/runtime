import { useState, type ReactNode } from "react";
import { messageOf } from "../../../api";
import { copy } from "../../../copy";
import { cn } from "../../../ui/cn";
import { useInputRoom } from "../../../ui/room";
import { Banner } from "../banner/Banner";
import { GhostContext, useGhost } from "../basics";
import { Button } from "../button/Button";
import { Card } from "../Card";

export type FormProps = {
  // the fields (`TextInput`, `NumberInput`, `DateInput`, `Select`, `ChoiceInput`, `Toggle`, `Checkbox`, a `Banner`, a
  // `Grid` of two short fields side by side) in reading order
  children: ReactNode;
  // the deed on the one primary button („Anlegen“, „Speichern“)
  submitLabel: string;
  // runs on the button or Enter; while its promise runs the button turns busy, a failure shows above the buttons
  onSubmit: () => void | Promise<void>;
  // with it, a secondary „Abbrechen“ left of the deed
  onCancel?: () => void;
  // with it, the form stands in its own card under this title, one to four words („Neuer Auftrag“)
  title?: string;
  // the card's one line under the title: where the entry lands („Landet in Aufträge, Phase Anfrage“)
  statement?: ReactNode;
  // what the card's (i) explains: which fields are required, what happens after; never a sentence on screen
  info?: string;
  // the fields in two columns on a wide screen, one on a phone. Default: 1
  columns?: 1 | 2;
  // the deed not possible yet (a required field is empty)
  disabled?: boolean;
  // fields and buttons as grey shapes
  ghost?: boolean;
};

// The order form of the design line (designlinie 12, „Auftragsmaske“): fields one under the other, 16 px apart, at the
// end on the right „Abbrechen“ and the one primary button in ink. One column keeps a form as wide as a form reads
// (584 px with its card); with a title it stands in its own card. In a `Dialog` or a `SideSheet`, where a form
// belongs, the window brings the title and the form stands bare in it.
export function Form({ children, submitLabel, onSubmit, onCancel, title, statement, info, columns = 1, disabled = false, ghost: asked }: FormProps) {
  const ghost = useGhost(asked);
  const inRoom = useInputRoom();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const form = (
    <form
      noValidate
      data-ghost={ghost || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && !busy && !ghost) void send();
      }}
      className="flex min-w-0 flex-1 flex-col gap-4"
    >
      <GhostContext.Provider value={ghost}>
        <div className={cn("grid min-w-0 gap-4", columns === 2 && "grid-cols-2 gap-x-3 narrow:grid-cols-1")}>{children}</div>
        {problem && <Banner tone="warning" text={problem} />}
        <div className="mt-auto flex flex-wrap justify-end gap-2 pt-2">
          {onCancel && <Button label={copy.record.cancel} onClick={onCancel} />}
          <Button label={submitLabel} variant="primary" submit busy={busy} disabled={disabled} />
        </div>
      </GhostContext.Provider>
    </form>
  );
  return (
    <div className={cn("flex w-full min-w-0 flex-col", columns === 1 && !inRoom && "max-w-[36.5rem]", inRoom && "flex-1")}>
      {title && !inRoom ? (
        <Card title={title} statement={statement} info={info} ghost={ghost}>
          {form}
        </Card>
      ) : (
        form
      )}
    </div>
  );
}
