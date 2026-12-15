/**
 * CSV for the report exports (docs/07-api.md, docs/06 §3).
 *
 * Two details that look cosmetic and are not:
 * - a UTF-8 BOM, because Excel on Windows reads a plain UTF-8 file as the system codepage and
 *   turns every Arabic name into noise;
 * - CRLF line endings, which is what RFC 4180 asks for and what every spreadsheet accepts.
 *
 * A field is quoted only when it has to be, and a quote inside it is doubled, so a customer name
 * with a comma cannot shift a column. A field that starts like a formula is prefixed so the
 * spreadsheet shows it as text instead of evaluating it (see `FORMULA_LEAD`).
 */
const BOM = '\uFEFF';

/**
 * A cell that a spreadsheet would treat as a formula instead of text. Ticket subjects, customer
 * names and knowledge titles are user-controlled, so a value like `=HYPERLINK("http://x")` or
 * `@SUM(1+1)` would run when the file is opened in Excel or Sheets. Prefixing the cell with an
 * apostrophe is the convention every spreadsheet reads as "this is text", and it costs nothing
 * for the values that are not affected. Numbers are never touched, so a negative amount stays a
 * number.
 */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/**
 * A cell the caller has already checked as a phone number.
 *
 * Everything else a person typed is guarded, because the guard is cheap and a spreadsheet running a
 * formula is not. A phone number is the one value where the guard would be wrong: it starts with `+`
 * by design, and prefixing it puts an apostrophe in front of every row. Only a caller that knows the
 * column is a phone wraps it with `phoneCell`, and even then the value has to match the shape below
 * or it is guarded like any other text.
 */
export interface CsvPhoneCell {
  readonly csvPhone: string;
}

export function phoneCell(value: string | null | undefined): CsvPhoneCell | '' {
  return value ? { csvPhone: value } : '';
}

/** Digits, spaces, dashes, dots and parentheses, optionally with a leading plus: 5 to 20 characters. */
const PHONE_SHAPE = /^\+?[0-9][0-9 ().-]{4,19}$/;

function field(value: string | number | null | undefined | CsvPhoneCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const isPhone = typeof value === 'object';
  const text = isPhone ? value.csvPhone : String(value);
  const safePhone = isPhone && PHONE_SHAPE.test(text);
  const guarded = !safePhone && FORMULA_LEAD.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function toCsv(rows: Array<Array<string | number | null | undefined | CsvPhoneCell>>): string {
  return BOM + rows.map((row) => row.map(field).join(',')).join('\r\n') + '\r\n';
}

/** A file name a browser saves without asking questions: ASCII only, dated. */
export function csvFilename(kind: string, to: Date): string {
  return `nexadesk-${kind}-${to.toISOString().slice(0, 10)}.csv`;
}
