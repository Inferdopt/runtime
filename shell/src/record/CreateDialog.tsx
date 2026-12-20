import { useEffect, useRef } from "react";
import type { DataRecord, Value } from "../api";
import { copy } from "../copy";
import { newDraft } from "../fields/draft";
import { FormFields } from "../fields/FormFields";
import { useOnlyChoice } from "../fields/pickers";
import { useForm } from "../fields/useForm";
import { formFields } from "../lib/screens";
import { entityOf, useModule, useOrg } from "../org";
import { Button } from "../ui/Button";
import { ErrorText } from "../ui/controls";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";

const TWO_COLUMNS_FROM = 6;

// "Anlegen" for any entity: the fields its record screen shows, required ones first to be complained about.
// `initial` sets what the place it was opened from already knows (the customer, a typed name), shown or not.
export function CreateDialog({ module, entityName, initial = {}, initialTitles = {}, onCreated, onClose }: { module: string; entityName: string; initial?: Record<string, Value>; initialTitles?: Record<string, string>; onCreated: (record: DataRecord) => void; onClose: () => void }) {
  const { api, meta, report } = useOrg();
  const found = useModule(module);
  const entity = entityOf(found, entityName);
  const screen = entity.record_screen ? found.screens[entity.record_screen] : undefined;
  const names = formFields(entity, screen?.kind === "record" ? screen : undefined, found.actions);
  // the formula fields its record screen shows, worked out while the form is typed
  const computed = (screen?.kind === "record" ? screen.sections.flatMap((section) => section.fields ?? []) : []).filter((name) => entity.fields[name]?.formula);
  const form = useForm(entity.fields, names, () => newDraft(entity.fields, names, meta.me, initial, initialTitles));
  useOnlyChoice(module, entity.fields, names, form);
  const toast = useToast();
  const created = useRef(false);
  const about = `${module}.${entityName}`;

  useEffect(() => {
    report({ type: "form.opened", module, attrs: { form: "create", entity: about } });
    return () => {
      if (!created.current) report({ type: "form.cancelled", module, attrs: { form: "create", entity: about } });
    };
  }, [report, module, about]);

  const send = () =>
    form.submit(async (values) => {
      const record = await api.create(module, entityName, { ...initial, ...values });
      created.current = true;
      toast({ message: copy.record.created(record._title) });
      onCreated(record);
    });

  return (
    <Dialog
      title={copy.record.create(entity.label.one)}
      wide={names.length >= TWO_COLUMNS_FROM}
      onClose={onClose}
      onSubmit={() => void send()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={form.busy}>
            {copy.record.cancel}
          </Button>
          <Button type="submit" variant="primary" loading={form.busy}>
            {copy.record.createSubmit}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <FormFields module={module} fields={entity.fields} names={names} draft={form.draft} errors={form.errors} columns={names.length >= TWO_COLUMNS_FROM ? 2 : 1} computed={computed} onChange={form.change} />
        {form.problem && <ErrorText>{form.problem}</ErrorText>}
      </div>
    </Dialog>
  );
}
