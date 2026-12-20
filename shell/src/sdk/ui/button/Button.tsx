import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import { useContext, type ComponentProps, type ReactElement } from "react";
import { Button as Pressable } from "../../../ui/Button";
import { cn } from "../../../ui/cn";
import { InHead, useGhost } from "../basics";

export type ButtonProps = {
  // what it does, a verb („Anlegen“, „Senden“); with `iconOnly` it is what is read out
  label: string;
  // primary: the one main step of a view, ink (at most one per view); secondary: the second choice, white with a
  // line; quiet: side matters, no surface. Default: `secondary`
  variant?: "primary" | "secondary" | "quiet";
  // a lucide icon before the label („plus“, „download“)
  icon?: IconName;
  // only the icon shows (Zurück/Weiter); needs `icon`
  iconOnly?: boolean;
  // what happens on a press
  onClick?: () => void;
  // sends the `Form` it stands in, instead of `onClick`
  submit?: boolean;
  // not pressable now; say why elsewhere, a grey dead end is never the only hint
  disabled?: boolean;
  // its step runs: a spinner, not pressable
  busy?: boolean;
  // a grey button of its size, not pressable
  ghost?: boolean;
};

// The shell's older button (ui/Button.tsx), kept for screens written for it.
type OlderButtonProps = ComponentProps<typeof Pressable>;

const VARIANTS = { primary: "primary", secondary: "secondary", quiet: "ghost" } as const;
// 36 px, in a card's or a section's head 32 px (designlinie 13)
const SIZES = { normal: { text: "md", icon: "largeIcon" }, head: { text: "sm", icon: "icon" } } as const;
const GHOST_SIZES = { normal: "h-9 px-3.5 text-body touch:h-11", head: "h-8 px-3 text-small touch:h-11" };

// A button in the look of the apps: ink for the one main step, never the brand's blue (that is the system's).
export function Button(props: ButtonProps): ReactElement;
/** @deprecated a screen written before the library: use `label`, `variant` and `icon` */
export function Button(props: OlderButtonProps): ReactElement;
export function Button(props: ButtonProps | OlderButtonProps) {
  return "label" in props && typeof props.label === "string" ? <Drawn {...(props as ButtonProps)} /> : <Pressable {...(props as OlderButtonProps)} />;
}

function Drawn({ label, variant = "secondary", icon, iconOnly = false, onClick, submit = false, disabled, busy, ghost: asked }: ButtonProps) {
  const ghost = useGhost(asked);
  const place = useContext(InHead) ? "head" : "normal";
  const glyph = icon && <DynamicIcon name={icon} aria-hidden strokeWidth={2} className="size-4 shrink-0" fallback={() => <span aria-hidden className="inline-block size-4" />} />;
  if (ghost)
    return (
      <span data-ghost aria-hidden className={cn("ui-ghost inline-flex w-fit max-w-full shrink-0 items-center gap-2 rounded-control font-medium whitespace-nowrap text-transparent", iconOnly ? "size-8" : GHOST_SIZES[place])}>
        {iconOnly ? null : label}
      </span>
    );
  return (
    <Pressable className="w-fit max-w-full" variant={VARIANTS[variant]} size={iconOnly ? SIZES[place].icon : SIZES[place].text} type={submit ? "submit" : "button"} onClick={onClick} disabled={disabled} loading={busy} aria-label={iconOnly ? label : undefined} title={label}>
      {!(busy && iconOnly) && glyph}
      {!iconOnly && <span className="min-w-0 truncate">{label}</span>}
    </Pressable>
  );
}
