import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

import { cn } from "./lib/cn.js";
import { Label } from "./label.js";

/**
 * Field — label, control, description and error as one accessible unit.
 *
 * The alternative to this component is repeating the same three `id`s and the
 * same `aria-describedby` join on every form in the product, which is exactly
 * where accessibility drifts. Here the wiring happens once: the single child
 * control receives `id`, `aria-describedby` (description and error together, in
 * reading order) and `aria-invalid`.
 *
 * The error is announced through an always-present, screen-reader-only live
 * region rather than through the visible paragraph. A live region that is
 * inserted at the same moment as its text is frequently not announced, and one
 * that is hidden with `display: none` never is; keeping an empty region mounted
 * and filling it is the pattern that works.
 *
 * `required` renders the word "(required)" rather than an asterisk alone, because
 * punctuation and colour are not signals every user receives.
 */
export interface FieldProps {
  readonly id: string;
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly error?: string | null;
  readonly required?: boolean;
  /** Optional trailing control in the label row, e.g. a "Forgot password?" link. */
  readonly action?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

interface DescribedControlProps {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

export function Field({
  id,
  label,
  description,
  error,
  required = false,
  action,
  className,
  children,
}: FieldProps) {
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;

  const child = Children.only(children);
  const control = isValidElement(child)
    ? cloneElement(child as ReactElement<DescribedControlProps>, {
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      })
    : child;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <Label htmlFor={id}>
          {label}
          {required ? (
            <span className="ml-1 font-normal text-muted-foreground">(required)</span>
          ) : null}
        </Label>
        {action}
      </div>
      {control}
      {description ? (
        <p id={descriptionId} className="text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-xs text-status-short">
          {error}
        </p>
      ) : null}
      <span aria-live="polite" className="sr-only">
        {error ?? ""}
      </span>
    </div>
  );
}
