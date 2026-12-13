import {
  Ban,
  Check,
  CircleDashed,
  Clock3,
  Minus,
  ShieldCheck,
  TriangleExclamationPoint,
  OctagonExclamationPoint,
  X,
} from "lucide-react";
import type { ReactNode } from "react";

import type { AttendanceStanding, AttendanceStatus, ResultStatus } from "@ams/contracts";
import { cn } from "./lib/cn.js";

/**
 * StatusIndicator — status as glyph + label + tint.
 *
 * The brief forbids conveying status by colour alone, and this is the component
 * that makes that rule structural rather than a convention. Each status owns a
 * *distinct silhouette* (tick, cross, clock, shield, dash) as well as a tint, so
 * the indicator survives greyscale printing, the most common form of colour
 * vision deficiency, and a screenshot pasted into an email.
 *
 * Attendance is also printed from the attendance page, which is why the glyph is
 * an inline SVG rather than a background image.
 */

type Tone = "sufficient" | "warning" | "short" | "neutral" | "accent";

const toneText: Record<Tone, string> = {
  sufficient: "text-status-sufficient",
  warning: "text-status-warning",
  short: "text-status-short",
  neutral: "text-muted-foreground",
  accent: "text-accent",
};

const toneSurface: Record<Tone, string> = {
  sufficient: "border-status-sufficient/35 bg-status-sufficient/10",
  warning: "border-status-warning/40 bg-status-warning/12",
  short: "border-status-short/40 bg-status-short/10",
  neutral: "border-border-strong bg-foreground/[0.04]",
  accent: "border-accent/35 bg-accent/10",
};

export interface StatusIndicatorProps {
  readonly glyph: ReactNode;
  readonly label: string;
  readonly tone: Tone;
  /** `chip` is the default inline form; `dot` is glyph-only with an accessible name. */
  readonly variant?: "chip" | "plain";
  readonly className?: string;
  /** Extra detail appended after the label, e.g. "· next 4 classes". */
  readonly detail?: string;
}

export function StatusIndicator({
  glyph,
  label,
  tone,
  variant = "chip",
  className,
  detail,
}: StatusIndicatorProps) {
  const accessible = detail ? `${label} — ${detail}` : label;
  if (variant === "plain") {
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-sm", toneText[tone], className)}>
        <span className="inline-flex shrink-0" aria-hidden="true">
          {glyph}
        </span>
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span
      title={accessible}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        toneSurface[tone],
        toneText[tone],
        className,
      )}
    >
      <span className="inline-flex shrink-0" aria-hidden="true">
        {glyph}
      </span>
      <span>{label}</span>
      {detail ? <span className="font-normal opacity-80">{detail}</span> : null}
    </span>
  );
}

const STANDING_LABELS: Record<AttendanceStanding, string> = {
  sufficient: "Sufficient",
  warning: "Close to requirement",
  short: "Below requirement",
  no_data: "No classes yet",
};

/**
 * Attendance standing. Each standing gets a different glyph shape:
 * tick, warning triangle, filled octagon, and an empty dashed circle for "we do
 * not know yet", which is visibly *not* the same as a zero.
 */
export function StandingIndicator({
  standing,
  className,
  requiredPercentage,
  variant,
}: {
  readonly standing: AttendanceStanding;
  readonly className?: string;
  readonly requiredPercentage?: number;
  readonly variant?: "chip" | "plain";
}) {
  const glyphSize = "size-3.5";
  const glyph =
    standing === "sufficient" ? (
      <Check className={glyphSize} strokeWidth={2.5} />
    ) : standing === "warning" ? (
      <TriangleExclamationPoint className={glyphSize} />
    ) : standing === "short" ? (
      <OctagonExclamationPoint className={glyphSize} />
    ) : (
      <CircleDashed className={glyphSize} />
    );
  const tone: Tone =
    standing === "sufficient"
      ? "sufficient"
      : standing === "warning"
        ? "warning"
        : standing === "short"
          ? "short"
          : "neutral";
  const detail =
    requiredPercentage === undefined ? undefined : `requires ${String(requiredPercentage)}%`;
  return (
    <StatusIndicator
      glyph={glyph}
      label={STANDING_LABELS[standing]}
      tone={tone}
      variant={variant}
      detail={detail}
      {...(className ? { className } : {})}
    />
  );
}

const ATTENDANCE_LABELS: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  late: "Late",
  excused: "Excused",
};

/**
 * A single attendance mark. `null` means the session carries no per-student
 * record, which happens for exactly one reason — the class was cancelled — so it
 * is labelled as such rather than shown as missing data.
 */
export function AttendanceStatusIndicator({
  status,
  cancelled = false,
  className,
  variant,
}: {
  readonly status: AttendanceStatus | null;
  readonly cancelled?: boolean;
  readonly className?: string;
  readonly variant?: "chip" | "plain";
}) {
  const size = "size-3.5";
  if (cancelled || status === null) {
    return (
      <StatusIndicator
        glyph={<Ban className={size} />}
        label="Class cancelled"
        tone="neutral"
        variant={variant}
        className={className}
      />
    );
  }
  const map: Record<AttendanceStatus, { glyph: ReactNode; tone: Tone }> = {
    present: { glyph: <Check className={size} strokeWidth={2.5} />, tone: "sufficient" },
    absent: { glyph: <X className={size} strokeWidth={2.5} />, tone: "short" },
    late: { glyph: <Clock3 className={size} />, tone: "warning" },
    excused: { glyph: <ShieldCheck className={size} />, tone: "neutral" },
  };
  const entry = map[status];
  return (
    <StatusIndicator
      glyph={entry.glyph}
      label={ATTENDANCE_LABELS[status]}
      tone={entry.tone}
      variant={variant}
      className={className}
    />
  );
}

const RESULT_LABELS: Record<ResultStatus, string> = {
  graded: "Graded",
  absent: "Absent",
  not_submitted: "Not submitted",
  not_graded: "Not graded",
};

/**
 * An assessment outcome. `graded` is the only state that carries a mark; the
 * other three are rendered with their own glyph and wording so "not graded" can
 * never be mistaken for a zero.
 */
export function ResultStatusIndicator({
  status,
  className,
  variant,
}: {
  readonly status: ResultStatus;
  readonly className?: string;
  readonly variant?: "chip" | "plain";
}) {
  const size = "size-3.5";
  if (status === "graded") {
    return (
      <StatusIndicator
        glyph={<Check className={size} strokeWidth={2.5} />}
        label={RESULT_LABELS.graded}
        tone="sufficient"
        variant={variant}
        className={className}
      />
    );
  }
  if (status === "absent") {
    return (
      <StatusIndicator
        glyph={<X className={size} strokeWidth={2.5} />}
        label={RESULT_LABELS.absent}
        tone="short"
        variant={variant}
        className={className}
      />
    );
  }
  if (status === "not_submitted") {
    return (
      <StatusIndicator
        glyph={<Minus className={size} strokeWidth={2.5} />}
        label={RESULT_LABELS.not_submitted}
        tone="warning"
        variant={variant}
        className={className}
      />
    );
  }
  return (
    <StatusIndicator
      glyph={<CircleDashed className={size} />}
      label={RESULT_LABELS.not_graded}
      tone="neutral"
      variant={variant}
      className={className}
    />
  );
}
