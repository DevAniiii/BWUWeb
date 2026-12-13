import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Joins conditional class names and resolves Tailwind conflicts so a caller's
 * `className` always wins over a component's own utilities.
 *
 * Every component in this package takes `className` and passes it through here.
 * Without the merge step, `className="h-10"` on a component that already sets
 * `h-8` would emit both classes and the winner would depend on stylesheet order
 * rather than on intent.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
