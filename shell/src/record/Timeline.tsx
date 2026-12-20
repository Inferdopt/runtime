import { ArrowRight, MessageSquareText, Paperclip, Pencil, Plus, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { messageOf, type About, type TimelineEntry } from "../api";
import { copy } from "../copy";
import { formatWhen } from "../lib/format";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { cn } from "../ui/cn";
import { ErrorText, Input } from "../ui/controls";

const NOTE = "note.added";
const ICONS: Record<string, LucideIcon> = { [NOTE]: MessageSquareText, "file.uploaded": Paperclip, "record.created": Plus, "record.updated": Pencil, "action.run": ArrowRight };

// What happened to a record, newest first, and the place to write a note about it. Notes read as text; the steps
// the system recorded stay quieter.
export function Timeline({ about, entries, onNoted }: { about: About; entries: TimelineEntry[]; onNoted: () => void }) {
  const { api } = useOrg();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const note = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.addNote([about], text.trim());
      setText("");
      onNoted();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <form
        className="flex shrink-0 items-center gap-2 border-b border-hairline py-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void note();
        }}
      >
        <Input aria-label={copy.record.notePlaceholder} placeholder={copy.record.notePlaceholder} value={text} onChange={(event) => setText(event.target.value)} className="h-8 text-small" />
        {/* the button comes with the words, never a grey one that does nothing */}
        {(text.trim() || busy) && (
          <Button type="submit" size="sm" loading={busy}>
            {copy.record.noteSave}
          </Button>
        )}
      </form>
      {problem && <ErrorText>{problem}</ErrorText>}
      {entries.length === 0 ? (
        <p className="py-3 text-small text-ink-muted">{copy.record.timelineEmpty}</p>
      ) : (
        <ol>
          {entries.map((entry) => {
            const Icon = ICONS[entry.type] ?? ArrowRight;
            const isNote = entry.type === NOTE;
            return (
              <li key={entry.id} className="flex items-start gap-3 border-b border-hairline py-2.5 narrow:flex-wrap narrow:gap-y-0.5">
                <Icon className={cn("mt-[3px] size-4 shrink-0", isNote ? "text-ink" : "text-ink-faint")} aria-hidden />
                <p className={cn("min-w-0 flex-1 whitespace-pre-wrap", isNote ? "text-ink" : "text-ink-body")}>{entry.text}</p>
                {/* The runtime's sentence usually starts with who it was; then the name is not said twice. */}
                <p className="shrink-0 pt-px text-small text-ink-muted narrow:basis-full narrow:pl-7">{[entry.person && !entry.text.startsWith(entry.person.name) ? entry.person.name : null, formatWhen(entry.time)].filter(Boolean).join(" · ")}</p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
