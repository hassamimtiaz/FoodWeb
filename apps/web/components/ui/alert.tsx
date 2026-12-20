import type { ReactNode } from "react";
import { TONES, type Tone } from "./badge";
import { cn } from "./cn";
import { AlertIcon, CheckIcon } from "./icons";

/** Inline message. Add role="alert" only for messages that appear after an action. */
export function Alert({
  tone = "neutral",
  title,
  children,
  role,
  className,
}: {
  tone?: Tone;
  title?: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
  className?: string;
}) {
  const Icon = tone === "success" ? CheckIcon : AlertIcon;
  return (
    <div role={role} className={cn("flex gap-3 rounded-control border border-current/15 px-3.5 py-3 text-sm", TONES[tone], className)}>
      <Icon className="mt-0.5" />
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={title ? "opacity-90" : undefined}>{children}</div>}
      </div>
    </div>
  );
}
