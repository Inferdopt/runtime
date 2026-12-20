import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { downloads, messageOf, type RecordDocument } from "../api";
import { copy } from "../copy";
import { download, isPage, isPhoto, useLink } from "../files/links";
import { Thumbnail, Viewer } from "../files/Viewer";
import { formatSize, formatWhen } from "../lib/format";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { Notice } from "../ui/layout";
import { useToast } from "../ui/Toast";

function SaveLink({ file }: { file: RecordDocument }) {
  const { api } = useOrg();
  const url = useLink(api, downloads.file(file.id, "save"));
  return (
    <a href={url ?? undefined} aria-disabled={!url} download aria-label={copy.files.saveFile(file.name)} title={copy.files.save} className="grid size-8 shrink-0 place-items-center rounded-inner touch:size-11 text-ink-muted transition-colors duration-100 hover:bg-surface-tint hover:text-ink">
      <Download className="size-4" aria-hidden />
    </a>
  );
}

// A record's files, newest first: a photo by its small picture, every file opened large in place (photos and PDFs)
// or in a new tab, saved by the button at its end; ticked ones go together as one ZIP.
export function Files({ files, title }: { files: RecordDocument[]; title: string }) {
  const { api } = useOrg();
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [zipping, setZipping] = useState(false);
  if (files.length === 0) return <Notice title={copy.record.filesEmpty} />;
  const shown = files.filter((file) => isPhoto(file.mime) || isPage(file.mime));
  const zip = async () => {
    setZipping(true);
    try {
      await download(api, downloads.zip(picked, title));
      setPicked([]);
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    } finally {
      setZipping(false);
    }
  };
  return (
    <>
      {picked.length > 0 && (
        <div className="flex h-11 items-center justify-end border-b border-hairline">
          <Button size="sm" loading={zipping} onClick={() => void zip()}>
            {!zipping && <Download className="size-4" aria-hidden />}
            {copy.files.zip(picked.length)}
          </Button>
        </div>
      )}
      <ul>
        {files.map((file) => {
          const viewable = shown.indexOf(file);
          return (
            <li key={file.id} className="flex min-h-11 items-center gap-3 border-b border-hairline py-1.5">
              <label className="-mx-1 grid size-6 shrink-0 cursor-pointer place-items-center touch:-mx-3 touch:size-11">
                <input
                  type="checkbox"
                  aria-label={copy.files.choose(file.name)}
                  checked={picked.includes(file.id)}
                  onChange={(event) => setPicked(event.target.checked ? [...picked, file.id] : picked.filter((id) => id !== file.id))}
                  className="size-4 accent-brand-strong touch:size-5"
                />
              </label>
              {isPhoto(file.mime) ? <Thumbnail api={api} file={file} className="size-9 touch:size-11" onOpen={() => setOpen(viewable)} /> : <FileText className="mx-2.5 size-4 shrink-0 text-ink-faint" aria-hidden />}
              <div className="flex min-w-0 flex-1 items-center gap-3 narrow:flex-col narrow:items-start narrow:gap-0">
                <button type="button" onClick={() => (viewable >= 0 ? setOpen(viewable) : void download(api, downloads.file(file.id, "save")))} className="max-w-full min-w-0 truncate rounded-sm text-left font-medium text-ink underline decoration-transparent underline-offset-4 transition-colors duration-100 hover:decoration-ink">
                  {file.name}
                </button>
                <span className="shrink-0 text-small text-ink-muted">
                  {formatSize(file.size)}
                  <span className="hidden narrow:inline"> · {formatWhen(file.taken_at ?? file.uploaded_at)}</span>
                </span>
                <span className="ml-auto shrink-0 text-small text-ink-muted narrow:hidden">{[file.uploaded_by?.name, formatWhen(file.taken_at ?? file.uploaded_at)].filter(Boolean).join(" · ")}</span>
              </div>
              <SaveLink file={file} />
            </li>
          );
        })}
      </ul>
      {open !== null && <Viewer api={api} files={shown} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}
