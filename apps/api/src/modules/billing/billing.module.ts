import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { EntitlementsService } from './entitlements.service';
import { InvoicePdfService } from './invoice-pdf.service';

@Module({
  imports: [StorageModule],
  controllers: [BillingController],
  providers: [BillingService, EntitlementsService, InvoicePdfService],
  exports: [BillingService, EntitlementsService]
})
export class BillingModule {}
