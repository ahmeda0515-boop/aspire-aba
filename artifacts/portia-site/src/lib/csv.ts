/**
 * Quotes a value for CSV and neutralizes spreadsheet formula prefixes,
 * including formulas hidden behind leading spaces or control characters.
 */
export function escapeCsvCell(value: string | null | undefined): string {
  if (value == null) return '""';
  const raw = String(value);
  const neutralized = /^[\s\u0000-\u001f]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}