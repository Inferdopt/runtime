import { Fragment, type ReactNode } from "react";
import { cn } from "./cn";
import { useNarrow } from "./width";

type Column = { label: string; className?: string };
type Row = { key: string; cells: ReactNode[]; onOpen?: () => void; active?: boolean };

// Rows of plain facts under quiet column names, hairlines between them. A row with `onOpen` is clickable. Narrow,
// each row is its first value over the others, each beside its column's name, so nothing needs a sideways scroll.
export function SimpleTable({ columns, rows, className }: { columns: Column[]; rows: Row[]; className?: string }) {
  const narrow = useNarrow();
  if (narrow)
    return (
      <ul className={cn("text-body", className)}>
        {rows.map((row) => {
          const content = (
            <>
              <span className="font-medium text-ink">{row.cells[0]}</span>
              {row.cells.length > 1 && (
                <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 text-small">
                  {row.cells.slice(1).map((cell, index) => (
                    <Fragment key={columns[index + 1]?.label ?? index}>
                      <dt className="text-ink-muted">{columns[index + 1]?.label}</dt>
                      <dd className="text-right text-ink-body [overflow-wrap:anywhere]">{cell}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}
            </>
          );
          const frame = cn("flex w-full flex-col gap-1 border-b border-hairline px-4 py-2.5 text-left", row.active && "bg-surface-sunken");
          return (
            <li key={row.key}>
              {row.onOpen ? (
                <button type="button" onClick={row.onOpen} className={cn(frame, "transition-colors duration-100 active:bg-surface-sunken")}>
                  {content}
                </button>
              ) : (
                <div className={frame}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  return (
    <table className={cn("w-full border-collapse text-body", className)}>
      <thead>
        <tr className="h-9 border-b border-hairline">
          {columns.map((column) => (
            <th key={column.label} scope="col" className={cn("px-4 text-left text-meta font-medium whitespace-nowrap text-ink-muted first:pl-6 last:pr-6", column.className)}>
              {column.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} onClick={row.onOpen} className={cn("h-11 border-b [&>td]:py-1.5 border-hairline transition-colors duration-100", row.onOpen && "cursor-pointer hover:bg-surface", row.active && "bg-surface-sunken")}>
            {row.cells.map((cell, index) => (
              <td key={index} className={cn("px-4 text-ink-body first:pl-6 first:font-medium first:text-ink last:pr-6", columns[index]?.className)}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
