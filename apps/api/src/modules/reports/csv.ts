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
const FORMULA_LEAD = /^[=@\t\r]/;
/**
 * A leading `+` or `-` is a formula lead too, but it is also how every phone number in the product
 * starts. Prefixing those would put a stray apostrophe in front of each one, so the sign only counts
 * when what follows is not a plain number or phone: `+1+1` is guarded, `+201099887766` is left alone.
 * The cost of leaving a phone alone is that a spreadsheet may reformat it; the cost of the other
 * choice is a column of numbers that all look broken.
 */
const SIGNED_NUMBER = /^[+-][0-9 ().-]*$/;

function field(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = String(value);
  const looksLikeFormula = FORMULA_LEAD.test(text) || (/^[+-]/.test(text) && !SIGNED_NUMBER.test(text));
  const guarded = looksLikeFormula ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return BOM + rows.map((row) => row.map(field).join(',')).join('\r\n') + '\r\n';
}

/** A file name a browser saves without asking questions: ASCII only, dated. */
export function csvFilename(kind: string, to: Date): string {
  return `nexadesk-${kind}-${to.toISOString().slice(0, 10)}.csv`;
}
