import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Semantic status tone. Use this instead of reaching for a hex or a raw
 * Tailwind palette class — those do not flip with the theme, and the app used
 * to encode "dobrze / uwaga / źle" in four different reds and three purples.
 */
export type Tone = "good" | "warn" | "bad" | "info" | "neutral" | undefined;

/*
 * Only two tones are allowed to be loud.
 *
 * `warn` and `bad` mean a human has to do something, so they get hue. `good`,
 * `info` and `neutral` are the states an operator sees on nearly every row of
 * every screen — painting those too is what turned the panel into confetti and
 * left nothing standing out. They read as ordinary text; the icon and the label
 * carry the meaning.
 */
const TONE_TEXT: Record<string, string> = {
  good: "text-foreground",
  warn: "text-warning",
  bad: "text-destructive",
  info: "text-muted-foreground",
  neutral: "text-muted-foreground",
};

const TONE_BADGE: Record<string, string> = {
  good: "border-border bg-transparent text-foreground",
  warn: "border-warning/30 bg-warning/10 text-warning",
  bad: "border-destructive/30 bg-destructive/10 text-destructive",
  info: "border-border bg-transparent text-muted-foreground",
  neutral: "border-border bg-muted/60 text-muted-foreground",
};

export function toneTextClass(tone: Tone) {
  return tone ? (TONE_TEXT[tone] ?? "") : "";
}

export function toneBadgeClass(tone: Tone) {
  return tone ? (TONE_BADGE[tone] ?? TONE_BADGE.neutral) : TONE_BADGE.neutral;
}
