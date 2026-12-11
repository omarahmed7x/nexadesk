import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import fontkit from 'fontkit';
import PDFDocument from 'pdfkit';
import { PrismaService } from '../../database/prisma.service';
import type { TenantContext } from '../../database/tenant-context';
import { StorageService } from '../storage/storage.service';
import { visualRuns } from './text-direction';

/** Where the embedded fonts live. dist/modules/billing and src/modules/billing are the same depth. */
const FONT_DIR = process.env.INVOICE_FONT_DIR ?? resolve(__dirname, '../../../assets/fonts');

/**
 * The Arabic plan names. The database stores one name per plan, and the web app translates
 * them in its i18n files; the document needs the same words without a round trip through
 * the browser, so the four seeded keys are named here and anything else keeps its stored
 * name rather than inventing a translation.
 */
const PLAN_NAMES_AR: Record<string, string> = {
  starter: 'المبتدئ',
  growth: 'النمو',
  scale: 'التوسع',
  enterprise: 'المؤسسات'
};

const PAGE = { width: 595.28, height: 841.89, margin: 48 };
const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;
const INK = '#1b1f24';
const MUTED = '#5b6472';
const RULE = '#d7dce3';
const BAND = '#f2f4f7';

type FontName = 'regular' | 'semi' | 'bold';

export interface InvoicePdfInput {
  locale: 'ar' | 'en';
  organizationName: string;
  timezone: string;
  invoice: {
    number: string;
    status: 'draft' | 'open' | 'paid' | 'void' | 'uncollectible';
    currency: string;
    subtotal: string;
    tax: string;
    total: string;
    issuedAt: Date;
    dueAt: Date;
    paidAt: Date | null;
    periodStart: Date;
    periodEnd: Date;
  };
  lines: Array<{ description: string; quantity: number; unitPrice: string; amount: string }>;
}

const LABELS = {
  ar: {
    title: 'فاتورة',
    number: 'رقم الفاتورة',
    issued: 'تاريخ الإصدار',
    due: 'تاريخ الاستحقاق',
    periodStart: 'بداية الفترة',
    periodEnd: 'نهاية الفترة',
    paid: 'تاريخ الدفع',
    description: 'البيان',
    quantity: 'الكمية',
    unitPrice: 'سعر الوحدة',
    amount: 'القيمة',
    subtotal: 'المجموع قبل الضريبة',
    tax: 'الضريبة',
    total: 'الإجمالي المستحق',
    footer: 'صدرت هذه الفاتورة آليًا من NexaDesk، ولا تحتاج إلى توقيع.',
    status: {
      draft: 'مسودة',
      open: 'غير مدفوعة',
      paid: 'مدفوعة',
      void: 'ملغاة',
      uncollectible: 'متعذرة التحصيل'
    }
  },
  en: {
    title: 'Invoice',
    number: 'Invoice number',
    issued: 'Issued',
    due: 'Due',
    periodStart: 'Period start',
    periodEnd: 'Period end',
    paid: 'Paid',
    description: 'Description',
    quantity: 'Qty',
    unitPrice: 'Unit price',
    amount: 'Amount',
    subtotal: 'Subtotal',
    tax: 'Tax',
    total: 'Total due',
    footer: 'Generated automatically by NexaDesk. No signature is required.',
    status: {
      draft: 'Draft',
      open: 'Unpaid',
      paid: 'Paid',
      void: 'Void',
      uncollectible: 'Uncollectible'
    }
  }
} as const;

/**
 * The invoice PDF (docs/01 C-09): generated on the server with an embedded Arabic font,
 * never printed from the browser. One generator for both languages so the numbers on the
 * page always come from the invoice row and its lines, the same figures the screen shows.
 */
@Injectable()
export class InvoicePdfService {
  private readonly logger = new Logger(InvoicePdfService.name);
  private fonts: Record<FontName, Buffer> | null = null;
  private coverage?: { hasGlyphForCodePoint: (codePoint: number) => boolean };
  /** Characters already reported, so a name repeated on every line warns once per process. */
  private readonly reportedMissing = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService
  ) {}

  /**
   * Returns the invoice as PDF bytes. The first request renders and stores the file and
   * links it to the invoice; later requests read the stored bytes, so the document a
   * customer downloaded yesterday is the document they download today.
   */
  async get(tenant: TenantContext, invoiceId: string, locale: 'ar' | 'en'): Promise<{ body: Buffer; filename: string }> {
    const invoice = await this.prisma.scoped.invoice.findFirst({
      where: { id: invoiceId, organizationId: tenant.organizationId },
      include: {
        lines: { orderBy: { periodStart: 'asc' } },
        organization: true,
        subscription: { select: { billingCycle: true } }
      }
    });
    if (!invoice) throw new NotFoundException({ code: 'INVOICE_NOT_FOUND', message: 'Invoice not found' });

    if (invoice.pdfFileId) {
      const stored = await this.prisma.scoped.storedFile.findFirst({
        where: { id: invoice.pdfFileId, organizationId: tenant.organizationId, deletedAt: null }
      });
      if (stored) {
        try {
          return { body: await this.storage.get(stored.storageKey), filename: stored.originalName };
        } catch (error) {
          this.logger.warn(`Stored PDF ${stored.id} is missing from disk, rendering it again: ${(error as Error).message}`);
        }
      }
    }

    // The organization has no timezone of its own, so dates print in the timezone its
    // default business hours are counted in, falling back to the platform default.
    const businessHours = await this.prisma.scoped.businessHours.findFirst({
      where: { organizationId: tenant.organizationId, isDefault: true },
      select: { timezone: true }
    });

    // Line descriptions are stored as "<plan key> (<cycle>)", which is not what a reader of
    // an Arabic invoice should get. The plan row carries both names, so the document is
    // written in the language of the request and the stored text stays the fallback.
    const planIds = invoice.lines.map((line) => line.planId).filter((id): id is string => Boolean(id));
    const plans = planIds.length
      ? await this.prisma.unscoped.subscriptionPlan.findMany({ where: { id: { in: planIds } } })
      : [];
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const cycle = invoice.subscription.billingCycle;

    const filename = `invoice-${invoice.number}.pdf`;
    const body = await this.render({
      locale,
      organizationName: invoice.organization.name,
      timezone: businessHours?.timezone ?? 'Africa/Cairo',
      invoice: {
        number: invoice.number,
        status: invoice.status,
        currency: invoice.currency,
        subtotal: invoice.subtotal.toFixed(2),
        tax: invoice.tax.toFixed(2),
        total: invoice.total.toFixed(2),
        issuedAt: invoice.issuedAt,
        dueAt: invoice.dueAt,
        paidAt: invoice.paidAt,
        periodStart: invoice.periodStart,
        periodEnd: invoice.periodEnd
      },
      lines: invoice.lines.map((line) => ({
        description: this.describe(line.description, line.planId ? planById.get(line.planId) : undefined, cycle, locale),
        quantity: line.quantity,
        unitPrice: line.unitPrice.toFixed(2),
        amount: line.amount.toFixed(2)
      }))
    });

    await this.store(tenant, invoiceId, filename, body);
    return { body, filename };
  }

  private async store(tenant: TenantContext, invoiceId: string, filename: string, body: Buffer): Promise<void> {
    const stored = await this.storage.put(tenant.organizationId, body, '.pdf');
    await this.prisma.withTenantTransaction(tenant, async (tx) => {
      const file = await tx.storedFile.create({
        data: {
          organizationId: tenant.organizationId,
          ownerUserId: null,
          storageDriver: stored.driver,
          storageKey: stored.key,
          originalName: filename,
          mimeType: 'application/pdf',
          sizeBytes: BigInt(stored.sizeBytes),
          checksumSha256: stored.checksumSha256,
          visibility: 'organization',
          scanStatus: 'skipped',
          status: 'stored',
          entityType: 'invoice',
          entityId: invoiceId
        }
      });
      await tx.invoice.update({ where: { id: invoiceId }, data: { pdfFileId: file.id } });
    });
  }

  /** Builds the document. Public so a test can render a sample without touching the database. */
  async render(input: InvoicePdfInput): Promise<Buffer> {
    const labels = LABELS[input.locale];
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE.margin,
      info: {
        Title: `${labels.title} ${input.invoice.number}`,
        Author: input.organizationName,
        Subject: `${labels.title} ${input.invoice.number}`
      }
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    const finished = new Promise<Buffer>((done, fail) => {
      doc.on('end', () => done(Buffer.concat(chunks)));
      doc.on('error', fail);
    });

    this.registerFonts(doc);
    let y = PAGE.margin;

    // Header: the organization on the right of an Arabic page, the invoice number on the left.
    y = this.draw(doc, input.organizationName, PAGE.margin, y, CONTENT_WIDTH, { font: 'semi', size: 15, align: input.locale === 'ar' ? 'right' : 'left' });
    y = this.draw(doc, input.invoice.number, PAGE.margin, y + 2, CONTENT_WIDTH, { font: 'regular', size: 10, color: MUTED, align: input.locale === 'ar' ? 'right' : 'left', base: 'ltr' });
    y += 10;
    y = this.draw(doc, labels.title, PAGE.margin, y, CONTENT_WIDTH, { font: 'bold', size: 24, align: input.locale === 'ar' ? 'right' : 'left' });
    y = this.draw(doc, labels.status[input.invoice.status], PAGE.margin, y + 2, CONTENT_WIDTH, {
      font: 'regular',
      size: 10,
      color: MUTED,
      align: input.locale === 'ar' ? 'right' : 'left'
    });
    y += 14;
    doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + CONTENT_WIDTH, y).lineWidth(0.8).strokeColor(RULE).stroke();
    y += 16;

    // Dates and period, two labelled cells per row, first cell on the right for Arabic.
    const timezone = input.timezone;
    const cells: Array<[string, string]> = [
      [labels.issued, this.date(input.invoice.issuedAt, timezone)],
      [labels.due, this.date(input.invoice.dueAt, timezone)],
      [labels.periodStart, this.date(input.invoice.periodStart, timezone)],
      [labels.periodEnd, this.date(input.invoice.periodEnd, timezone)]
    ];
    if (input.invoice.paidAt) cells.push([labels.paid, this.date(input.invoice.paidAt, timezone)]);

    for (let index = 0; index < cells.length; index += 2) {
      const pair = cells.slice(index, index + 2);
      let rowHeight = 0;
      pair.forEach(([label, value], column) => {
        const width = CONTENT_WIDTH / 2 - 12;
        const x = input.locale === 'ar' ? PAGE.margin + CONTENT_WIDTH - width - column * (width + 12) : PAGE.margin + column * (width + 12);
        const align = input.locale === 'ar' ? 'right' : 'left';
        this.draw(doc, label, x, y, width, { font: 'regular', size: 9, color: MUTED, align });
        this.draw(doc, value, x, y + 12, width, { font: 'regular', size: 11, align, base: 'ltr' });
        rowHeight = 34;
      });
      y += rowHeight;
    }
    y += 6;

    // Line items. Column order follows the reading direction, so the description sits at
    // the start of the row in both languages.
    const columns = [
      { key: 'description' as const, label: labels.description, width: 232, align: 'start' as const },
      { key: 'quantity' as const, label: labels.quantity, width: 44, align: 'end' as const },
      { key: 'unitPrice' as const, label: labels.unitPrice, width: 104, align: 'end' as const },
      { key: 'amount' as const, label: labels.amount, width: 119, align: 'end' as const }
    ];
    const columnX = (columnIndex: number, width: number): number => {
      const before = columns.slice(0, columnIndex).reduce((total, column) => total + column.width, 0);
      return input.locale === 'ar' ? PAGE.margin + CONTENT_WIDTH - before - width : PAGE.margin + before;
    };
    const cellAlign = (align: 'start' | 'end'): 'left' | 'right' =>
      (align === 'start') === (input.locale === 'ar') ? 'right' : 'left';

    doc.rect(PAGE.margin, y, CONTENT_WIDTH, 22).fill(BAND);
    columns.forEach((column, index) => {
      this.draw(doc, column.label, columnX(index, column.width), y + 6, column.width, {
        font: 'semi',
        size: 9,
        color: MUTED,
        align: cellAlign(column.align)
      });
    });
    y += 22;

    for (const line of input.lines) {
      const cellsOfRow: Array<{ text: string; width: number; align: 'left' | 'right'; base: 'rtl' | 'ltr' }> = columns.map((column, index) => ({
        text:
          column.key === 'description'
            ? line.description
            : column.key === 'quantity'
              ? String(line.quantity)
              : this.money(column.key === 'unitPrice' ? line.unitPrice : line.amount, input.invoice.currency),
        width: column.width,
        align: cellAlign(column.align),
        base: column.key === 'description' ? (input.locale === 'ar' ? 'rtl' : 'ltr') : 'ltr'
      }));
      // The description may need more than one line; every other cell is one line.
      let rowHeight = 20;
      const heights = cellsOfRow.map((cell, index) => this.height(doc, cell.text, cell.width, { font: 'regular', size: 10 }));
      rowHeight = Math.max(rowHeight, ...heights) + 8;
      cellsOfRow.forEach((cell, index) => {
        this.drawParagraph(doc, cell.text, columnX(index, cell.width), y + 5, cell.width, {
          font: 'regular',
          size: 10,
          align: cell.align,
          base: cell.base
        });
      });
      y += rowHeight;
      doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + CONTENT_WIDTH, y).lineWidth(0.5).strokeColor(RULE).stroke();
    }

    // Totals, at the left of an Arabic page: the numbers are Latin and read left to right.
    y += 18;
    const totalsWidth = 220;
    const totalsX = input.locale === 'ar' ? PAGE.margin : PAGE.margin + CONTENT_WIDTH - totalsWidth;
    const totalRow = (label: string, value: string, strong = false): void => {
      this.draw(doc, label, totalsX, y, totalsWidth / 2, { font: strong ? 'semi' : 'regular', size: strong ? 12 : 10, align: 'left' });
      this.draw(doc, value, totalsX + totalsWidth / 2, y, totalsWidth / 2, {
        font: strong ? 'bold' : 'regular',
        size: strong ? 12 : 10,
        align: 'right',
        base: 'ltr'
      });
      y += strong ? 22 : 18;
    };
    totalRow(labels.subtotal, this.money(input.invoice.subtotal, input.invoice.currency));
    if (Number(input.invoice.tax) > 0) totalRow(labels.tax, this.money(input.invoice.tax, input.invoice.currency));
    doc.moveTo(totalsX, y - 4).lineTo(totalsX + totalsWidth, y - 4).lineWidth(0.8).strokeColor(RULE).stroke();
    y += 4;
    totalRow(labels.total, this.money(input.invoice.total, input.invoice.currency), true);

    // Footer.
    this.draw(doc, labels.footer, PAGE.margin, PAGE.height - PAGE.margin - 24, CONTENT_WIDTH, {
      font: 'regular',
      size: 8,
      color: MUTED,
      align: input.locale === 'ar' ? 'right' : 'left'
    });

    doc.end();
    return finished;
  }

  private registerFonts(doc: PDFKit.PDFDocument): void {
    this.fonts ??= {
      regular: readFileSync(join(FONT_DIR, 'IBMPlexSansArabic-Regular.ttf')),
      semi: readFileSync(join(FONT_DIR, 'IBMPlexSansArabic-SemiBold.ttf')),
      bold: readFileSync(join(FONT_DIR, 'IBMPlexSansArabic-Bold.ttf'))
    };
    doc.registerFont('regular', this.fonts.regular);
    doc.registerFont('semi', this.fonts.semi);
    doc.registerFont('bold', this.fonts.bold);
  }

  private describe(
    stored: string,
    plan: { key: string; name: string } | undefined,
    cycle: string,
    locale: 'ar' | 'en'
  ): string {
    // Line items are written as "<plan key> (<cycle>)" and carry no plan id, so the key is
    // read back from that text when the row is not linked to a plan.
    const match = /^([a-z][a-z0-9-]*) \((monthly|annual)\)$/.exec(stored);
    const key = plan?.key ?? match?.[1];
    const billingCycle = match?.[2] ?? cycle;
    const name = plan?.name ?? key;
    if (!name) return stored;
    if (locale === 'ar') {
      const cycleAr = billingCycle === 'annual' ? 'اشتراك سنوي' : 'اشتراك شهري';
      return `${PLAN_NAMES_AR[name] ?? name} — ${cycleAr}`;
    }
    return `${name} — ${billingCycle === 'annual' ? 'annual subscription' : 'monthly subscription'}`;
  }

  private money(value: string, currency: string): string {
    const grouped = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value));
    return `${grouped} ${currency}`;
  }

  private date(value: Date, timezone: string): string {
    return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: timezone }).format(value);
  }

  /**
   * A character the embedded font has no glyph for is drawn as an empty box, which nobody
   * notices until a customer does. The font is asked before the page is drawn and the missing
   * code points are logged with the text they came from; the character is not dropped.
   */
  private warnMissingGlyphs(text: string): void {
    this.coverage ??= fontkit.openSync(join(FONT_DIR, 'IBMPlexSansArabic-Regular.ttf')) as unknown as {
      hasGlyphForCodePoint: (codePoint: number) => boolean;
    };
    const missing: number[] = [];
    for (const character of Array.from(text)) {
      if (/\s/.test(character)) continue;
      const codePoint = character.codePointAt(0) as number;
      if (this.reportedMissing.has(codePoint)) continue;
      if (!this.coverage.hasGlyphForCodePoint(codePoint)) missing.push(codePoint);
    }
    if (missing.length === 0) return;
    for (const codePoint of missing) this.reportedMissing.add(codePoint);
    this.logger.warn(
      `Invoice PDF: the embedded font has no glyph for ${missing.map((codePoint) => `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`).join(', ')}; the page will show a box there. Text: "${text}"`
    );
  }

  private prepare(doc: PDFKit.PDFDocument, options: { font: FontName; size: number; color?: string }): void {
    doc.font(options.font).fontSize(options.size).fillColor(options.color ?? INK);
  }

  /**
   * The pieces of a line in the order they are drawn, each word with the space that comes
   * before it. pdfkit writes a string word by word and does not add the spaces itself, so
   * the line is measured and placed here rather than handed over as one string.
   */
  private pieces(doc: PDFKit.PDFDocument, text: string, base: 'rtl' | 'ltr'): Array<{ text: string; width: number; space: number }> {
    const space = doc.widthOfString(' ');
    const pieces: Array<{ text: string; width: number; space: number }> = [];
    let pendingSpace = false;
    for (const run of visualRuns(text, base)) {
      let words = run.text.split(/\s+/).filter(Boolean);
      let leading = /^\s/.test(run.text);
      let trailing = /\s$/.test(run.text);
      // Inside a right-to-left run the words themselves run right to left, so they are
      // drawn in reverse: the first word of the sentence ends up furthest right.
      if (run.rtl) {
        words = words.reverse();
        [leading, trailing] = [trailing, leading];
      }
      words.forEach((word, index) => {
        const gap = index > 0 || (index === 0 && pendingSpace) ? space : 0;
        pieces.push({ text: word, width: doc.widthOfString(word), space: gap });
      });
      if (leading && pieces.length > words.length) pieces[pieces.length - words.length]!.space = space;
      pendingSpace = trailing;
    }
    return pieces;
  }

  /** Draws one line and returns the y after it. */
  private draw(
    doc: PDFKit.PDFDocument,
    text: string,
    x: number,
    y: number,
    width: number,
    options: { font: FontName; size: number; color?: string; align: 'left' | 'right' | 'center'; base?: 'rtl' | 'ltr' }
  ): number {
    this.prepare(doc, options);
    this.warnMissingGlyphs(text);
    const pieces = this.pieces(doc, text, options.base ?? 'rtl');
    const total = pieces.reduce((sum, piece) => sum + piece.width + piece.space, 0);
    let cursor = options.align === 'right' ? x + width - total : options.align === 'center' ? x + (width - total) / 2 : x;
    for (const piece of pieces) {
      cursor += piece.space;
      doc.text(piece.text, cursor, y, { lineBreak: false });
      cursor += piece.width;
    }
    doc.x = x;
    return y + options.size * 1.6;
  }

  /** Wraps by words, then draws each wrapped line with the bidi-aware line drawer. */
  private drawParagraph(
    doc: PDFKit.PDFDocument,
    text: string,
    x: number,
    y: number,
    width: number,
    options: { font: FontName; size: number; color?: string; align: 'left' | 'right'; base?: 'rtl' | 'ltr' }
  ): number {
    this.prepare(doc, options);
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (doc.widthOfString(candidate) <= width || !current) current = candidate;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    let cursorY = y;
    for (const line of lines) {
      this.draw(doc, line, x, cursorY, width, options);
      cursorY += options.size * 1.6;
    }
    return cursorY;
  }

  private height(
    doc: PDFKit.PDFDocument,
    text: string,
    width: number,
    options: { font: FontName; size: number }
  ): number {
    this.prepare(doc, options);
    const words = text.split(/\s+/).filter(Boolean);
    let lines = 1;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (doc.widthOfString(candidate) <= width || !current) current = candidate;
      else {
        lines += 1;
        current = word;
      }
    }
    return lines * options.size * 1.6;
  }
}
