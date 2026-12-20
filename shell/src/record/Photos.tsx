import { Camera, ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { messageOf, type About, type RecordDocument } from "../api";
import { copy } from "../copy";
import { isPhoto } from "../files/links";
import { Thumbnail, Viewer } from "../files/Viewer";
import { formatWhen } from "../lib/format";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { Notice } from "../ui/layout";
import { useToast } from "../ui/Toast";

// Takes a photo with the phone's camera, or picks several, and keeps them on the record one after another.
export function PhotoButtons({ about, onAdded }: { about: About; onAdded: () => void }) {
  const { api } = useOrg();
  const toast = useToast();
  const camera = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const take = async (list: FileList | null) => {
    const chosen = [...(list ?? [])];
    if (!chosen.length) return;
    setBusy(true);
    let kept = 0;
    try {
      for (const file of chosen) {
        await api.upload(file, [about]);
        kept += 1;
      }
      toast({ message: copy.files.photosAdded(kept) });
    } catch (error) {
      toast({ message: messageOf(error), tone: "danger" });
    } finally {
      setBusy(false);
      if (kept) onAdded();
    }
  };
  const reset = (input: HTMLInputElement) => void (input.value = "");
  return (
    <>
      <Button size="sm" variant="primary" loading={busy} onClick={() => camera.current?.click()}>
        {!busy && <Camera className="size-4" aria-hidden />}
        {copy.files.takePhoto}
      </Button>
      <Button size="sm" disabled={busy} onClick={() => pick.current?.click()} aria-label={copy.files.addPhotos}>
        <ImagePlus className="size-4" aria-hidden />
        <span className="narrow:hidden">{copy.files.addPhotos}</span>
      </Button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label={copy.files.takePhoto} onChange={(event) => { void take(event.target.files); reset(event.target); }} />
      <input ref={pick} type="file" accept="image/jpeg,image/png" multiple hidden aria-label={copy.files.addPhotos} onChange={(event) => { void take(event.target.files); reset(event.target); }} />
    </>
  );
}

// The photos on a record as a grid of small pictures with when they were taken and by whom; one opens large.
export function Photos({ files }: { files: RecordDocument[] }) {
  const { api } = useOrg();
  const [open, setOpen] = useState<number | null>(null);
  const photos = files.filter((file) => isPhoto(file.mime));
  if (photos.length === 0) return <Notice title={copy.files.photosEmpty} />;
  return (
    <>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9.5rem),1fr))] gap-3 py-3">
        {photos.map((file, index) => (
          <li key={file.id} className="flex min-w-0 flex-col gap-1">
            <Thumbnail api={api} file={file} className="aspect-[4/3] w-full" onOpen={() => setOpen(index)} />
            <span className="truncate text-small text-ink-muted">{[formatWhen(file.taken_at ?? file.uploaded_at), file.uploaded_by?.name].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
      {open !== null && <Viewer api={api} files={photos} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}
