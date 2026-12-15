import { toCsv } from './csv';

/**
 * The exports carry text a customer or an agent typed. A spreadsheet treats a cell that starts
 * with `=`, `+`, `-` or `@` as a formula, so those values are prefixed and shown as text.
 */
describe('toCsv', () => {
  it('keeps a comma inside its column', () => {
    expect(toCsv([['a,b', 'c']])).toBe('\uFEFF"a,b",c\r\n');
  });

  it('doubles a quote instead of breaking the row', () => {
    expect(toCsv([['say "hi"']])).toBe('\uFEFF"say ""hi"""\r\n');
  });

  it('prefixes a value a spreadsheet would run as a formula', () => {
    const csv = toCsv([['=HYPERLINK("http://example.test")'], ['+1+1'], ['-2+3'], ['@SUM(A1:A2)']]);
    expect(csv).toContain(`"'=HYPERLINK(""http://example.test"")"`);
    expect(csv).toContain("'+1+1");
    expect(csv).toContain("'-2+3");
    expect(csv).toContain("'@SUM(A1:A2)");
  });

  it('leaves a phone number alone, because the plus there is not a formula', () => {
    expect(toCsv([['+201099887766', '+1 (555) 010-9999']])).toBe('\uFEFF+201099887766,+1 (555) 010-9999\r\n');
  });

  it('leaves real numbers alone, including negative ones', () => {
    expect(toCsv([[1, -42, 0]])).toBe('\uFEFF1,-42,0\r\n');
  });

  it('leaves ordinary text untouched', () => {
    expect(toCsv([['طلب استرجاع', 'Youssef Kamal']])).toBe('\uFEFFطلب استرجاع,Youssef Kamal\r\n');
  });
});
