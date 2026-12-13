import { format, formatDistanceToNowStrict, isValid, parseISO } from "date-fns";


export const EMPTY_VALUE = "—";

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return isValid(value) ? value : null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (CALENDAR_DATE.test(trimmed)) {
    const [year, month, day] = trimmed.split("-").map(Number);
    if (year === undefined || month === undefined || day === undefined) return null;
    const local = new Date(year, month - 1, day);
    return isValid(local) ? local : null;
  }
  const parsed = parseISO(trimmed);
  return isValid(parsed) ? parsed : null;
}

export function formatDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM yyyy") : EMPTY_VALUE;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM yyyy, HH:mm") : EMPTY_VALUE;
}

export function formatDayMonth(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM") : EMPTY_VALUE;
}

export function formatWeekdayDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "EEE, d MMM yyyy") : EMPTY_VALUE;
}

export function formatTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "HH:mm") : EMPTY_VALUE;
}

export function formatRelative(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

export function formatDateRange(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): string {
  const from = formatDate(start);
  const to = formatDate(end);
  if (from === EMPTY_VALUE && to === EMPTY_VALUE) return EMPTY_VALUE;
  if (from === EMPTY_VALUE) return `Until ${to}`;
  if (to === EMPTY_VALUE) return `From ${from}`;
  return `${from} – ${to}`;
}

export function formatPercentage(
  value: number | null | undefined,
  fractionDigits = 1,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return `${value.toFixed(fractionDigits)}%`;
}

export function formatRatio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): string {
  if (numerator === null || numerator === undefined) return EMPTY_VALUE;
  if (denominator === null || denominator === undefined) return formatNumber(numerator);
  return `${formatNumber(numerator)} / ${formatNumber(denominator)}`;
}

export function formatMark(
  marks: number | null | undefined,
  outOf: number | null | undefined,
): string {
  if (marks === null || marks === undefined || !Number.isFinite(marks)) return EMPTY_VALUE;
  if (outOf === null || outOf === undefined) return formatNumber(marks);
  return `${formatNumber(marks)} / ${formatNumber(outOf)}`;
}

export function formatNumber(value: number | null | undefined, maxFractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: maxFractionDigits,
    minimumFractionDigits: 0,
  }).format(value);
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
}

export function formatCredits(value: number | null | undefined): string {
  return formatNumber(value, 1);
}

export function formatPercentagePoints(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)} pp`;
}

export function formatRecoveryAdvice(classesNeeded: number | null, isRecoverable: boolean): string {
  if (!isRecoverable) return "The requirement cannot be reached this term.";
  if (classesNeeded === null || classesNeeded === 0) return "The requirement is currently met.";
  return `Attend the next ${String(classesNeeded)} ${classesNeeded === 1 ? "class" : "classes"} consecutively.`;
}

export function formatClassCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return `${formatCount(value)} ${value === 1 ? "class" : "classes"}`;
}

export function formatUserAgent(userAgent: string | null | undefined): string {
  if (userAgent === null || userAgent === undefined || userAgent.trim().length === 0) {
    return "Unknown device";
  }
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Unknown browser";
  const platform = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/.test(ua)
        ? "iOS"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "unknown platform";
  return `${browser} on ${platform}`;
}

export function formatLabel(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim().length === 0) return EMPTY_VALUE;
  return value;
}
