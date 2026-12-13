import { cn } from "./lib/cn.js";

/**
 * Skeleton.
 *
 * A single, slow opacity pulse — no shimmer, no sweep. A moving highlight across
 * a page of placeholder rows is visually noisy in a tool that is open all day,
 * and it is the kind of animation that triggers vestibular discomfort. The pulse
 * is disabled entirely under `prefers-reduced-motion`.
 */
export function Skeleton({
  className,
  width,
}: {
  readonly className?: string;
  /** Convenience for a fixed width; otherwise use `className`. */
  readonly width?: string;
}) {
  return (
    <span
      aria-hidden="true"
      style={width ? { width } : undefined}
      className={cn(
        "block h-3 rounded-sm bg-foreground/[0.07] animate-pulse-soft motion-reduce:animate-none",
        className,
      )}
    />
  );
}

/** A stack of skeleton lines for prose blocks. */
export function SkeletonText({
  lines = 3,
  className,
}: {
  readonly lines?: number;
  readonly className?: string;
}) {
  return (
    <span className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={index === lines - 1 ? "w-2/3" : "w-full"} />
      ))}
    </span>
  );
}
