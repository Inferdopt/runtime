import { TEXT_LINK } from "./Button";
import { cn } from "./cn";

const ADDRESS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)]|\/o\/[^\s<>"]+[^\s<>".,;:!?)])/g;

// Text the server wrote, with the addresses in it turned into links. With `label` a link reads as that word
// instead of its address (a toast has no room for one).
export function Linked({ text, label, className }: { text: string; label?: string; className?: string }) {
  return (
    <>
      {text.split(ADDRESS).map((part, index) =>
        index % 2 ? (
          <a key={index} href={part} target="_blank" rel="noreferrer" className={cn(TEXT_LINK, "text-[length:inherit] break-all underline decoration-brand-strong/30 underline-offset-4 hover:decoration-brand-strong", className)}>
            {label ?? part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}
