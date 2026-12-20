import { LoaderCircle } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "./cn";

const BASE =
  "press inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap disabled:pointer-events-none disabled:opacity-50";

// Ink for what the person does: one primary button per view. Blue stays inferdopt's own (the platform's
// "Weiterentwickeln", progress, links), so an app's buttons never look like the system's; a module with an accent of
// its own (manifest `accent`) has its buttons in it.
const VARIANTS = {
  primary: "bg-action text-white hover:bg-action-hover",
  secondary: "border border-line-strong bg-surface-raised text-ink hover:border-ink",
  ghost: "text-ink-body hover:bg-surface-tint hover:text-ink",
  quiet: "text-ink-muted hover:bg-surface-tint hover:text-ink",
  danger: "bg-danger text-white hover:bg-[#a82b18]",
};

// A finger needs 44px; a mouse gets the denser sizes.
// `lg`: what a record offers in its header, the next step and its neighbours.
const SIZES = { lg: "h-10 px-4 text-body touch:h-11", md: "h-9 px-3.5 text-body touch:h-11", sm: "h-8 px-3 text-small touch:h-11", icon: "hit-area size-8 touch:size-11", largeIcon: "size-10 touch:size-11", smallIcon: "hit-area size-7 touch:size-11" };

type ButtonProps = { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; loading?: boolean } & ComponentProps<"button">;

export function Button({ variant = "secondary", size = "md", loading = false, disabled, className, children, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(BASE, VARIANTS[variant], SIZES[size], className)} disabled={disabled || loading} {...props}>
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export const TEXT_LINK = "inline-flex items-center gap-1 rounded-sm touch:min-h-11 text-small font-medium text-brand-strong transition-colors duration-100 hover:text-navy";
// a value that leads to its record (the offer an order came from), in the size of the text around it
export const VALUE_LINK = "rounded-sm text-brand-strong transition-colors duration-100 hover:text-navy";
