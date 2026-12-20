import { messageOf } from "../api";

// One step the person can take back: what it was, in a few words, and the write that undoes it.
export type Step = { label: string; back: () => Promise<unknown> | void };
// `problem`: why `back` failed, a sentence to show; the step is gone all the same
export type Taken = { step: Step; problem: string | null };
type Held = { step: Step; owner: string | null };

// how many steps Ctrl+Z reaches back at most
export const MOST_STEPS = 20;

export type Undo = ReturnType<typeof createUndo>;

// The open app's steps, newest last, in the memory of this browser tab. A step of a module's own screen carries the
// module's name (`owner`): that screen's writes keep its steps (sdk/data.ts). While a step is taken back the stack
// stands still: what `back` writes neither adds a step nor clears one.
export function createUndo() {
  let held: Held[] = [];
  let taking = false;
  const change = (next: (current: Held[]) => Held[]) => {
    if (!taking) held = next(held);
  };
  return {
    has: () => held.length > 0,
    push: (step: Step, owner: string | null = null) => change((current) => [...current, { step, owner }].slice(-MOST_STEPS)),
    // a write nothing takes back: Ctrl+Z never reaches past it to an older step
    clear: () => change(() => []),
    // a write of a module's own screen: its own steps stay, everyone else's go
    keep: (owner: string) => change((current) => current.filter((one) => one.owner === owner)),
    // the newest step, or the one given while it is still there, taken off and run back
    take: async (wanted?: Step): Promise<Taken | null> => {
      const found = wanted ? held.find((one) => one.step === wanted) : held.at(-1);
      if (!found || taking) return null;
      held = held.filter((one) => one !== found);
      taking = true;
      try {
        await found.step.back();
        return { step: found.step, problem: null };
      } catch (error) {
        return { step: found.step, problem: messageOf(error) };
      } finally {
        taking = false;
      }
    },
  };
}
