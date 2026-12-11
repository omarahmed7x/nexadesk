import { visualRuns } from './text-direction';

/**
 * The PDF draws a line word by word in the order these runs give it, so the order is what
 * decides whether an Arabic sentence reads correctly or backwards on the page.
 */
describe('visualRuns', () => {
  const words = (text: string): string[] => visualRuns(text).map((run) => run.text);

  it('keeps a right-to-left sentence in one run, in logical order', () => {
    expect(visualRuns('المجموع قبل الضريبة')).toEqual([{ text: 'المجموع قبل الضريبة', rtl: true }]);
  });

  it('puts an invoice number at the start of the line for an Arabic sentence', () => {
    const runs = visualRuns('فاتورة رقم INV-2026-0001');
    expect(runs.map((run) => run.rtl)).toEqual([false, true]);
    expect(runs[0]?.text).toBe('INV-2026-0001');
    expect(runs[1]?.text).toContain('فاتورة');
  });

  it('leaves an English sentence alone', () => {
    expect(visualRuns('Growth — monthly subscription')).toEqual([{ text: 'Growth — monthly subscription', rtl: false }]);
  });

  it('mirrors brackets that sit inside right-to-left text', () => {
    // Read left to right the line ends with the opening bracket, which is where an Arabic
    // reader starts from, so the bracket pair must be mirrored rather than printed as is.
    const runs = visualRuns('مقاعد إضافية (Add-on seats) لثلاثة مستخدمين');
    // The bracket that opens the aside in reading order sits at the right end of the
    // Arabic run before the Latin words, and it is drawn mirrored.
    expect(runs.at(-1)?.text.trimEnd().endsWith(')')).toBe(true);
    expect(runs[0]?.text.startsWith('(')).toBe(true);
  });

  it('keeps an amount as one left-to-right run', () => {
    const runs = visualRuns('49.00 USD');
    expect(runs).toEqual([{ text: '49.00 USD', rtl: false }]);
  });

  it('lays out a Latin line in the Arabic document left to right', () => {
    expect(visualRuns('Nile Soft Technologies').map((run) => run.text).join('')).toBe('Nile Soft Technologies');
  });

  it('returns nothing for an empty string', () => {
    expect(words('')).toEqual([]);
  });
});
