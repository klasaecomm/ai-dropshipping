import type { ReactNode } from "react";
import { AlertTriangle, Check, Clock, Info, X } from "lucide-react";

import { cn, type Tone } from "@/lib/utils";

const TONE_ICON = {
  good: Check,
  warn: AlertTriangle,
  bad: X,
  info: Info,
  neutral: Clock,
} as const;

const TONE_CLASS: Record<string, string> = {
  good: "bg-primary/10 text-foreground",
  warn: "bg-warning/12 text-warning",
  bad: "bg-destructive/10 text-destructive",
  info: "bg-primary/10 text-primary",
  neutral: "bg-muted/70 text-muted-foreground",
};

/**
 * Plakietka statusu według wizualizacji: zaokrąglona, bez ramki, jasne tło,
 * 14 px, 32 px wysokości. Ikona lub kropka po lewej niesie znaczenie także
 * dla osób, które nie rozróżniają barw.
 */
export function StatusPill({
  tone = "neutral",
  children,
  icon = true,
  dot = false,
  size = "md",
  className,
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: boolean;
  /** Kropka zamiast ikony (status kampanii: Aktywna, Wstrzymana). */
  dot?: boolean;
  size?: "md" | "sm";
  className?: string;
}) {
  const key = (tone ?? "neutral") as keyof typeof TONE_ICON;
  const Icon = TONE_ICON[key] ?? Clock;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-medium",
        size === "md" ? "h-8 px-3 text-sm" : "h-6 px-2.5 text-xs",
        TONE_CLASS[key] ?? TONE_CLASS.neutral,
        className,
      )}
    >
      {dot ? (
        <span
          className={cn(
            "size-2 rounded-full",
            key === "good" || key === "info"
              ? "bg-primary"
              : "bg-current opacity-70",
          )}
          aria-hidden
        />
      ) : (
        icon && (
          <Icon
            className={cn(size === "md" ? "size-4" : "size-3", "shrink-0")}
            strokeWidth={2.4}
            aria-hidden
          />
        )
      )}
      {children}
    </span>
  );
}
