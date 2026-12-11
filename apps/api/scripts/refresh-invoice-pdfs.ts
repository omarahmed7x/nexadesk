/**
 * Clears the PDF stored against every invoice so the next download renders it again.
 *
 * Invoices are immutable on purpose: the file served once is served again, so a customer's
 * copy never changes under them. That also means a fix to how the document is written cannot
 * reach an invoice that was already rendered. This script is that one-off: it drops the link
 * and retires the stored file, and the next `GET /billing/invoices/:id/pdf` renders and stores
 * a fresh copy with the same numbers.
 *
 * Run with the owner connection string (row-level security is bypassed for the fix):
 *   DATABASE_URL=... pnpm --filter @nexadesk/api exec ts-node scripts/refresh-invoice-pdfs.ts
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const invoices = await prisma.invoice.findMany({
    where: { pdfFileId: { not: null } },
    select: { id: true, number: true, pdfFileId: true }
  });
  for (const invoice of invoices) {
    await prisma.$transaction([
      prisma.invoice.update({ where: { id: invoice.id }, data: { pdfFileId: null } }),
      prisma.storedFile.update({ where: { id: invoice.pdfFileId as string }, data: { deletedAt: new Date() } })
    ]);
  }
  console.log(`cleared ${invoices.length} stored invoice PDF(s); each renders again on the next download`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
