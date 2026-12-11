import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { CsatModule } from '../csat/csat.module';
import { PrismaModule } from '../../database/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { SlaModule } from '../sla/sla.module';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';

@Module({
  imports: [SlaModule, PrismaModule, StorageModule, BillingModule, CsatModule],
  controllers: [TicketsController],
  providers: [TicketsService],
  exports: [TicketsService]
})
export class TicketsModule {}
