import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RealtimePublisherModule } from '../../gateways/realtime-publisher.module';
import { StorageModule } from '../storage/storage.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { EntitlementsService } from './entitlements.service';
import { InvoicePdfService } from './invoice-pdf.service';
import { UsageNoticesService } from './usage-notices.service';

@Module({
  imports: [StorageModule, NotificationsModule, RealtimePublisherModule],
  controllers: [BillingController],
  providers: [BillingService, EntitlementsService, InvoicePdfService, UsageNoticesService],
  exports: [BillingService, EntitlementsService, UsageNoticesService]
})
export class BillingModule {}
