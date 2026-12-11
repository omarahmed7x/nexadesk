/**
 * CSV for the report exports (docs/07-api.md, docs/06 §3).
 *
 * Two details that look cosmetic and are not:
 * - a UTF-8 BOM, because Excel on Windows reads a plain UTF-8 file as the system codepage and
 *   turns every Arabic name into noise;
 * - CRLF line endings, which is what RFC 4180 asks for and what every spreadsheet accepts.
 *
 * A field is quoted only when it has to be, and a quote inside it is doubled, so a customer name
 * with a comma cannot shift a column.
 */
const BOM = '\uFEFF';

function field(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return BOM + rows.map((row) => row.map(field).join(',')).join('\r\n') + '\r\n';
}

/** A file name a browser saves without asking questions: ASCII only, dated. */
export function csvFilename(kind: string, to: Date): string {
  return `nexadesk-${kind}-${to.toISOString().slice(0, 10)}.csv`;
}
