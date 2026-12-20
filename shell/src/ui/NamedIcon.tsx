import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { cn } from "./cn";

// A lucide icon a manifest names (`icon: clipboard-list`), loaded when it is first drawn; a name lucide does not know
// keeps its room empty rather than showing a wrong picture.
export function NamedIcon({ name, className }: { name: string; className?: string }) {
  return <DynamicIcon name={name as IconName} aria-hidden className={cn("shrink-0", className)} fallback={() => <span aria-hidden className={cn("inline-block shrink-0", className)} />} />;
}
