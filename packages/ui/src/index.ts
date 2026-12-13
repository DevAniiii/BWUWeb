/**
 * @ams/ui — the shared presentation layer.
 *
 * The barrel is curated rather than a dump: only components that more than one
 * portal screen needs live here, and each is accessible, typed, and takes
 * `className` through `cn()`. Feature-specific composition (a shortage table, a
 * marks grid, a session card) belongs to the feature, not to this package.
 */

export { cn } from "./lib/cn.js";

export { Button, buttonVariants, type ButtonProps } from "./button.js";
export { Input } from "./input.js";
export { Textarea } from "./textarea.js";
export { Label } from "./label.js";
export { Field, type FieldProps } from "./field.js";
export { Select, SelectRoot, SelectTrigger, SelectContent, SelectItem, type SelectOption, type SelectProps } from "./select.js";
export { Checkbox } from "./checkbox.js";
export { Switch } from "./switch.js";
export { Separator } from "./separator.js";
export { Progress, type ProgressProps } from "./progress.js";
export { Avatar, type AvatarProps } from "./avatar.js";
export { Badge, type BadgeProps } from "./badge.js";
export {
  AttendanceStatusIndicator,
  ResultStatusIndicator,
  StandingIndicator,
  StatusIndicator,
  type StatusIndicatorProps,
} from "./status-indicator.js";
export { EmptyState, type EmptyStateProps } from "./empty-state.js";
export { Skeleton, SkeletonText } from "./skeleton.js";
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
  type TableCellProps,
  type TableDensity,
  type TableHeadProps,
  type TableProps,
} from "./table.js";
export { DataTable, type ColumnMetaOptions, type DataTableProps } from "./data-table.js";
export { Pagination, type PaginationProps } from "./pagination.js";
export { Dialog, DialogRoot, DialogTrigger, DialogClose, type DialogProps } from "./dialog.js";
export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  ConfirmDialog,
  type ConfirmDialogProps,
} from "./alert-dialog.js";
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuTrigger,
} from "./dropdown-menu.js";
export { Tooltip, TooltipContent, TooltipProvider } from "./tooltip.js";
export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "./popover.js";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs.js";
export {
  Toaster,
  toast,
  useToast,
  type ToastInput,
  type ToastItem,
  type ToastTone,
} from "./toast.js";
