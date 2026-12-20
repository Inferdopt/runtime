import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { copy } from "../copy";
import { takesText } from "../lib/typing";
import { Rereads } from "../lib/useLoad";
import { useToast } from "../ui/Toast";
import type { Step, Undo } from "./stack";

// What a module's own screen reaches of the stack (sdk/data.ts). `push` gives back what takes that one step back, for
// a toast's „Rückgängig“.
export type Steps = { push: (step: Step, owner: string) => () => void; clear: () => void; keep: (owner: string) => void };

const UndoContext = createContext<Steps | null>(null);

// null outside an app's frame (a screen drawn alone in a test): there are no steps to keep or drop
export function useSteps(): Steps | null {
  return useContext(UndoContext);
}

// Ctrl+Z, Cmd+Z on a Mac; with Shift it is redo
const undoKey = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z";
// the browser's own undo of typed text applies in a field, and a dialog asks something first
const elsewhere = (target: EventTarget | null) => (target instanceof Element && (takesText(target) || target instanceof HTMLSelectElement)) || document.querySelector('[aria-modal="true"]') !== null;

// Ctrl+Z takes the open app's last step back and says so; afterwards every read of the page loads again, so each
// screen shows what holds now. A key a screen handled itself (`preventDefault`) is left to it.
export function UndoProvider({ undo, children }: { undo: Undo; children: ReactNode }) {
  const [rereads, setRereads] = useState(0);
  const toast = useToast();
  const takeBack = useCallback(
    async (wanted?: Step) => {
      const taken = await undo.take(wanted);
      if (!taken) return;
      setRereads((current) => current + 1);
      toast(taken.problem === null ? { message: copy.undo.done(taken.step.label) } : { message: copy.undo.failed(taken.step.label, taken.problem), tone: "danger" });
    },
    [undo, toast],
  );
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!undoKey(event) || event.repeat || event.defaultPrevented || elsewhere(event.target) || !undo.has()) return;
      event.preventDefault();
      void takeBack();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [undo, takeBack]);
  const steps = useMemo<Steps>(
    () => ({
      push: (step, owner) => {
        undo.push(step, owner);
        return () => void takeBack(step);
      },
      clear: undo.clear,
      keep: undo.keep,
    }),
    [undo, takeBack],
  );
  return (
    <UndoContext.Provider value={steps}>
      <Rereads.Provider value={rereads}>{children}</Rereads.Provider>
    </UndoContext.Provider>
  );
}
