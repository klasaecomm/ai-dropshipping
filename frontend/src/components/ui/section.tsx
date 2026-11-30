import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Tytuł sekcji na ekranie: 24 px, pogrubiony, opcjonalnie z jednym zdaniem
 * opisu i akcją po prawej. Sekcje dzieli powietrze i włos linii, nie karta.
 */
export function SectionHeading({
  title,
  description,
  action,
  count,
  as: Tag = "h2",
  size = "md",
  divider = false,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  /** Liczba w plakietce obok tytułu, np. kolejka propozycji. */
  count?: number;
  as?: "h2" | "h3";
  size?: "md" | "sm";
  divider?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-2",
        divider && "border-b border-border/70 pb-3",
        className,
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <Tag
            className={cn(
              size === "md" ? "text-title" : "text-lg font-semibold",
            )}
          >
            {title}
          </Tag>
          {count != null && (
            <span className="grid h-7 min-w-7 place-items-center rounded-full bg-primary/10 px-2 text-sm font-semibold tabular-nums text-primary">
              {count}
            </span>
          )}
        </div>
        {description && (
          <p className="mt-1 max-w-3xl text-base text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {action && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {action}
        </div>
      )}
    </div>
  );
}

/** Panel: biała karta z ramką, 24 px wypełnienia — pojemnik na formularz albo inspektor. */
export function Panel({
  children,
  className,
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border border-border/80 bg-card text-card-foreground",
        padded && "p-6",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Tytuł w panelu (inspektor, prawa kolumna): 22 px. */
export function PanelTitle({
  children,
  action,
  className,
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("mb-4 flex items-center justify-between gap-3", className)}
    >
      <h3 className="text-[1.375rem] font-semibold leading-tight">
        {children}
      </h3>
      {action}
    </div>
  );
}
