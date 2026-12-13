"use client";

import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * Select.
 *
 * Radix supplies the parts a native `<select>` cannot: an accessible listbox
 * button, type-ahead, and correct focus management inside a dialog. The API here
 * is deliberately the *options array* form rather than seven composable parts,
 * because every select in this product is a flat list of labelled values (a
 * subject, a status, a page size) and the composable form would triple the
 * markup at each of those call sites for no expressive gain.
 *
 * `Select.Value` is given the selected label explicitly. Radix otherwise resolves
 * it from the mounted items, which are unmounted while the menu is closed; passing
 * the label keeps the closed state deterministic.
 */
export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled?: boolean;
}

export interface SelectProps {
  readonly id?: string;
  readonly value: string | undefined;
  readonly onValueChange: (value: string) => void;
  readonly options: readonly SelectOption[];
  readonly placeholder?: string;
  /** Adds a "clear" entry that sets the value to the empty string. */
  readonly clearLabel?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly contentClassName?: string;
  readonly "aria-label"?: string;
  readonly "aria-describedby"?: string;
  readonly "aria-invalid"?: boolean;
  readonly name?: string;
}

export function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Select",
  clearLabel,
  disabled = false,
  className,
  contentClassName,
  name,
  ...aria
}: SelectProps) {
  const selected = options.find((option) => option.value === value);
  const entries = clearLabel ? [{ value: "", label: clearLabel }, ...options] : options;

  return (
    <SelectPrimitive.Root
      value={value ?? ""}
      onValueChange={onValueChange}
      disabled={disabled}
      name={name}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={aria["aria-label"]}
        aria-describedby={aria["aria-describedby"]}
        aria-invalid={aria["aria-invalid"]}
        className={cn(
          "flex h-8 w-full items-center justify-between gap-2 rounded-sm border border-border-strong bg-surface px-2.5 text-left text-sm text-foreground",
          "transition-colors duration-[120ms] ease-out motion-reduce:transition-none",
          "hover:bg-foreground/[0.03]",
          "disabled:cursor-not-allowed disabled:opacity-55",
          "aria-invalid:border-status-short",
          "data-[placeholder]:text-muted-foreground",
          className,
        )}
      >
        <span className="truncate">
          <SelectPrimitive.Value placeholder={placeholder}>
            {selected?.label}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className={cn(
            "z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-surface-raised shadow-overlay",
            "data-[state=open]:animate-panel-in motion-reduce:animate-none",
            contentClassName,
          )}
        >
          <SelectPrimitive.ScrollUpButton className="flex h-5 items-center justify-center text-muted-foreground">
            <ChevronUp className="size-3.5" aria-hidden="true" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1">
            {entries.map((option) => (
              <SelectPrimitive.Item
                key={option.value || "__all"}
                value={option.value}
                disabled={option.disabled ?? false}
                className={cn(
                  "relative flex h-7 cursor-default items-center rounded-sm pr-7 pl-2 text-sm text-foreground select-none",
                  "data-[highlighted]:bg-foreground/[0.06] data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
                )}
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2 inline-flex">
                  <Check className="size-3.5 text-accent" aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-5 items-center justify-center text-muted-foreground">
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/** Escape hatch for a select that needs custom item content. */
export const SelectRoot = SelectPrimitive.Root;
export const SelectTrigger = SelectPrimitive.Trigger;
export const SelectContent = SelectPrimitive.Content;
export const SelectItem = SelectPrimitive.Item;
export type SelectContentChild = ReactNode;
