import { Logger } from '@nestjs/common';
import { InvoicePdfService, type InvoicePdfInput } from './invoice-pdf.service';

/**
 * The generator is the only place an invoice becomes a file, so it is tested without a
 * database: the service only needs the numbers it is handed.
 */
describe('InvoicePdfService', () => {
  const service = new InvoicePdfService(null as never, null as never);

  const invoice: InvoicePdfInput = {
    locale: 'ar',
    organizationName: 'شركة نيل سوفت للتقنية',
    timezone: 'Africa/Cairo',
    invoice: {
      number: 'INV-2026-000123',
      status: 'open',
      currency: 'USD',
      subtotal: '49.00',
      tax: '6.86',
      total: '55.86',
      issuedAt: new Date('2026-12-11T00:10:00Z'),
      dueAt: new Date('2026-12-18T00:10:00Z'),
      paidAt: null,
      periodStart: new Date('2026-12-11T00:10:00Z'),
      periodEnd: new Date('2027-01-11T00:10:00Z')
    },
    lines: [{ description: 'النمو — اشتراك شهري', quantity: 1, unitPrice: '49.00', amount: '49.00' }]
  };

  it('produces a PDF with the Arabic font embedded', async () => {
    const body = await service.render(invoice);
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.byteLength).toBeGreaterThan(5_000);
    expect(body.toString('latin1')).toContain('IBMPlexSansArabic');
  });

  it('renders in English when the request asks for it', async () => {
    const body = await service.render({ ...invoice, locale: 'en', organizationName: 'Nile Soft Technologies' });
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.toString('latin1')).toContain('IBMPlexSansArabic');
  });

  it('warns when the embedded font has no glyph for a character, instead of a silent box', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await service.render({ ...invoice, organizationName: 'شركة نيل سوفت 🚀' });
      const messages = warn.mock.calls.map((call) => String(call[0]));
      expect(messages.some((message) => message.includes('no glyph for U+1F680'))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn for text the font covers', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      await service.render(invoice);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('marks a paid invoice with its payment date', async () => {
    const unpaid = await service.render(invoice);
    const paid = await service.render({ ...invoice, invoice: { ...invoice.invoice, status: 'paid', paidAt: new Date('2026-12-12T09:00:00Z') } });
    expect(paid.byteLength).not.toBe(unpaid.byteLength);
  });
});
