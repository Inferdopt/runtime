import { useState } from "react";
import { Card } from "../Card";
import { EmptyState } from "../empty-state/EmptyState";
import { RoleMatrix } from "../role-matrix/RoleMatrix";
import { DataTable } from "../table/DataTable";
import type { DataTableProps, Role, TableRights } from "../table/types";

// Roles are always shown as a table (decided 10.12.): on top the matrix role × field, below the real table as the chosen
// role sees it, both from the same `rights`. A press on a role in the matrix switches the table; a change in the
// matrix shows in the table at once. After inferdopt-role-prototype (`rolesEditor`: the matrix, then „So sieht … die
// Aufträge“ with what stays hidden). With one role there is nothing to compare: only the table.

export type RoleViewProps = Omit<DataTableProps, "rights" | "statement"> & {
  // the roles, one row each in the matrix, in their order
  roles: Role[];
  // the rights of each role by its id (suggestRights makes a first proposal); while they are not there yet
  // (`undefined`) both are ghosts
  rights: Record<string, TableRights> | undefined;
  // the role whose view the table shows; default the first, then the one pressed
  selected?: string;
  // a role was pressed in the matrix
  onSelect?: (roleId: string) => void;
  // a right changed in the matrix; without it the matrix only shows
  onRightsChange?: (roleId: string, rights: TableRights) => void;
};

export function RoleView({ roles, rights, selected, onSelect, onRightsChange, title, info, noun = ["Eintrag", "Einträge"], ghost: asked = false, ...table }: RoleViewProps) {
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const ghost = asked || !rights || !table.rows;
  const role = roles.find((entry) => entry.id === (selected ?? picked)) ?? roles[0];
  const own = role && rights ? rights[role.id] : undefined;
  if (roles.length < 2) return <DataTable {...table} title={title} info={info} noun={noun} rights={own} ghost={ghost} />;

  const hidden = table.columns.filter((column) => own?.columns?.[column.key] === "hidden").map((column) => column.label);
  const seen = table.columns.length - hidden.length;
  const name = `${title} als ${role?.name ?? ""}`;
  const about = [`So sieht die Rolle ${role?.name} die ${noun[1]}.`, hidden.length ? `Ausgeblendet: ${hidden.join(", ")}.` : "", info ?? ""].filter(Boolean).join(" ");
  return (
    <section className="flex min-w-0 flex-col gap-8" aria-label={title} aria-busy={ghost || undefined} data-ghost={ghost || undefined}>
      <RoleMatrix
        roles={roles}
        columns={table.columns}
        rights={rights}
        noun={noun[1]}
        selected={role?.id}
        onSelect={(id) => {
          setPicked(id);
          onSelect?.(id);
        }}
        onChange={onRightsChange}
        ghost={ghost}
      />
      {seen || ghost ? (
        <DataTable {...table} title={name} info={about} noun={noun} rights={own} ghost={ghost} />
      ) : (
        <Card title={name}>
          <EmptyState text={`${role?.name} sieht hier nichts.`} />
        </Card>
      )}
    </section>
  );
}
