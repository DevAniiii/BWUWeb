import { cn } from "./lib/cn.js";

export function Skeleton({
  className,
  width,
}: {
  readonly className?: string;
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
