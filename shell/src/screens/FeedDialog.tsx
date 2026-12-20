import { useState } from "react";
import { messageOf, type CalendarFeed } from "../api";
import { copy } from "../copy";
import { useLoad } from "../lib/useLoad";
import { useOrg } from "../org";
import { Button } from "../ui/Button";
import { Input } from "../ui/controls";
import { Dialog } from "../ui/Dialog";
import { useToast } from "../ui/Toast";

// A person's subscription to a calendar screen: one link of their own, which core signs for years and which counts
// only while the subscription stands; revoking it stops every calendar app that holds it.
export function FeedDialog({ module, screen, onClose }: { module: string; screen: string; onClose: () => void }) {
  const { api } = useOrg();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const feeds = useLoad(`feeds:${module}.${screen}`, async (signal) => {
    const mine = (await api.feeds(signal)).find((feed) => feed.module === module && feed.screen === screen) ?? null;
    return mine ? { feed: mine, url: await linkOf(mine) } : null;
  });
  async function linkOf(feed: CalendarFeed): Promise<string> {
    const { url } = await api.link(feed.path);
    return new URL(url, window.location.origin).toString();
  }
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await step();
    } catch (error) {
      setProblem(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const held = feeds.data;
  return (
    <Dialog
      title={copy.feed.title}
      description={copy.feed.text}
      onClose={onClose}
      footer={
        held ? (
          <>
            <Button
              variant="ghost"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await api.revokeFeed(held.feed.id);
                  toast({ message: copy.feed.revoked });
                  feeds.set(null);
                })
              }
            >
              {copy.feed.revoke}
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                void navigator.clipboard?.writeText(held.url).then(
                  () => toast({ message: copy.feed.copied }),
                  () => undefined,
                )
              }
            >
              {copy.feed.copy}
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            loading={busy}
            disabled={feeds.loading}
            onClick={() =>
              void run(async () => {
                const made = await api.subscribe(module, screen);
                feeds.set({ feed: made, url: await linkOf(made) });
              })
            }
          >
            {copy.feed.make}
          </Button>
        )
      }
    >
      {held && <Input readOnly value={held.url} aria-label={copy.feed.title} className="ph-no-capture" onFocus={(event) => event.currentTarget.select()} />}
      {(problem ?? feeds.error) ? <p className="text-small text-danger">{problem ?? messageOf(feeds.error)}</p> : null}
    </Dialog>
  );
}
