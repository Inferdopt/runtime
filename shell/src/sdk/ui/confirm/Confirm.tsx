import { useState } from "react";
import { messageOf } from "../../../api";
import { copy } from "../../../copy";
import { Button as Pressable } from "../../../ui/Button";
import { ErrorText } from "../../../ui/controls";
import { Dialog } from "../../../ui/Dialog";
import { Button, type ButtonProps } from "../button/Button";

export type ConfirmProps = {
  // the button that asks first („Senden“)
  trigger: string;
  // how the button looks: see `Button`. Default: `secondary`
  variant?: ButtonProps["variant"];
  // a lucide icon on the button
  icon?: ButtonProps["icon"];
  // the question („Mail an 12 Kunden senden?“)
  title: string;
  // one sentence what happens and that it cannot be undone
  text: string;
  // the deed on the primary button („Senden“). Default: `trigger`
  confirmLabel?: string;
  // runs on yes; while its promise runs the button turns busy, a failure stays in the dialog
  onConfirm: () => void | Promise<void>;
  // the button as a ghost
  ghost?: boolean;
};

// A button that asks before something that cannot be undone: the question, one sentence, „Abbrechen“ and the deed.
// Only for what cannot be taken back; everything else just happens and offers „Rückgängig“.
export function Confirm({ trigger, variant, icon, title, text, confirmLabel = trigger, onConfirm, ghost }: ConfirmProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const close = () => {
    setOpen(false);
    setProblem(null);
  };
  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      close();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button label={trigger} variant={variant} icon={icon} ghost={ghost} onClick={() => setOpen(true)} />
      {open && (
        <Dialog
          title={title}
          description={text}
          onClose={close}
          onSubmit={() => void confirm()}
          footer={
            <>
              {/* the focus starts on „Abbrechen“: what cannot be undone does not sit under the first Enter */}
              <Pressable data-start onClick={close} disabled={busy}>
                {copy.record.cancel}
              </Pressable>
              <Button label={confirmLabel} variant="primary" submit busy={busy} />
            </>
          }
        >
          {problem && <ErrorText>{problem}</ErrorText>}
        </Dialog>
      )}
    </>
  );
}
