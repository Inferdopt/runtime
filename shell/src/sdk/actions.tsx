import { useState, type ReactNode } from "react";
import type { DataRecord } from "../api";
import { recordActions } from "../lib/screens";
import { useActionFlow } from "../record/actions";
import { placeOf, useHost } from "./host";
import type { DataRow as Row, RowAction } from "./ui";

// a row has room for its first steps; the rest wait in its record (sdk/RecordView.tsx)
const ROW_MOST = 2;

// What a record of `entity` may do now, as the app names it („Genehmigen“): only the actions its rules and the
// person's rights allow on it (`_actions`), run through the shell's flow (its question first, its form, its toast).
// `of(row)` for `DataTable`'s `actions`; `dialog` stands once on the page.
export function useActions(entity: string, most = ROW_MOST): { of: (row: Row) => RowAction[]; dialog: ReactNode } {
  const host = useHost();
  const [module, name] = placeOf(host.module, entity);
  const found = host.meta.modules[module];
  const [row, setRow] = useState<string | null>(null);
  const flow = useActionFlow(module, host.changed);
  const of = (record: Row): RowAction[] =>
    found
      ? recordActions(found, name, record as DataRecord)
          .filter(([, action]) => !action.document)
          .slice(0, most)
          .map(([action, { label }]) => ({
            key: action,
            label,
            busy: flow.busy === action && row === record.id,
            run: () => {
              setRow(String(record.id));
              flow.start(action, record as DataRecord);
            },
          }))
      : [];
  return { of, dialog: flow.dialog };
}
