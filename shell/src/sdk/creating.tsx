import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

// What a page's parts say they stand for while they are drawn, so the others leave out what would stand there twice.
// An inner provider of the same kind leaves the outer one in charge.
function pageSaying<Value>() {
  type Said = { said: ReadonlyMap<string, Value>; say: (key: string, value: Value | null) => void };
  const Context = createContext<Said | null>(null);
  function Provider({ children }: { children: ReactNode }) {
    const outer = useContext(Context);
    const [said, setSaid] = useState<ReadonlyMap<string, Value>>(new Map());
    const say = useCallback((key: string, value: Value | null) => {
      setSaid((now) => {
        if ((now.get(key) ?? null) === value) return now;
        const next = new Map(now);
        if (value !== null) next.set(key, value);
        else next.delete(key);
        return next;
      });
    }, []);
    const shared = useMemo(() => ({ said, say }), [said, say]);
    return outer ? <>{children}</> : <Context.Provider value={shared}>{children}</Context.Provider>;
  }
  function useSay(key: string, value: Value | null): void {
    const say = useContext(Context)?.say;
    useEffect(() => {
      if (!say) return;
      say(key, value);
      return () => say(key, null);
    }, [say, key, value]);
  }
  const useSaid = (key: string): Value | null => useContext(Context)?.said.get(key) ?? null;
  return { Provider, useSay, useSaid };
}

// Which entities a page brings new records of through its own banner (sdk/CreateBanner.tsx), and how: `hero` while
// there are none yet (it stands in place of the empty list), `row` above the list. The page's tables then leave out
// their own „+ anlegen“ line, so the page has one way to add and one primary button.
type Size = "hero" | "row";
const creating = pageSaying<Size>();
export const CreatingProvider = creating.Provider;
// a banner says it stands for `entity` (`module.entity`) while it is drawn
export const useSayCreating = creating.useSay;
// whether a banner of the page adds records of `entity` (`module.entity`), and in which size
export const useCreating = creating.useSaid;

// Which records of a page (PageGrid) stand in which part, by `<kind>:<module.entity>`: `list` and `board` say they
// are drawn (`table` a catalog table of them), `steps` names the choice an overview's step row filters by. A list then leaves that choice out of its
// own filters (the row above filters it), and an overview beside a board leaves its row out (the columns count).
export type PageSay = "list" | "board" | "steps" | "table";
const onPage = pageSaying<string>();
export const PageSaysProvider = onPage.Provider;
// a part that says nothing (`kind` null) calls it too, so its hooks stay the same
export const useSayOnPage = (kind: PageSay | null, entity: string, value: string | null) => onPage.useSay(kind ? `${kind}:${entity}` : "", kind ? value : null);
export const useOnPage = (kind: PageSay, entity: string) => onPage.useSaid(`${kind}:${entity}`);
