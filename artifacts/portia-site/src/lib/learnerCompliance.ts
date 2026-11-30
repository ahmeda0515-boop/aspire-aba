import { format } from "date-fns";
import type { LearnerComplianceItem } from "@/lib/api";

function formatDate(value: string): string {
  return format(new Date(`${value}T00:00:00`), "MMM d, yyyy");
}

/** One-line description of a compliance item's state, e.g. "Due Dec 20, 2026 (20 days)". */
export function complianceDetail(item: LearnerComplianceItem): string {
  if (item.status === "missing") return "Not recorded";
  if (item.dueDate == null) return item.lastDate ? `Signed ${formatDate(item.lastDate)}` : "On file";
  const days = item.daysUntilDue ?? 0;
  if (item.status === "overdue") return `Overdue since ${formatDate(item.dueDate)} (${-days} day${days === -1 ? "" : "s"})`;
  if (days === 0) return "Due today";
  return `Due ${formatDate(item.dueDate)} (${days} day${days === 1 ? "" : "s"})`;
}
