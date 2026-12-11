import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { RealtimePublisherModule } from '../../gateways/realtime-publisher.module';
import { SlaController } from './sla.controller';
import { SlaSchedulerService } from './sla-scheduler.service';
import { SlaService } from './sla.service';
import { SlaSweepService } from './sla-sweep.service';
import { SweepCoordinator } from './sweep-coordinator.service';

@Module({
  imports: [PrismaModule, RealtimePublisherModule],
  controllers: [SlaController],
  providers: [SlaService, SlaSweepService, SweepCoordinator, SlaSchedulerService],
  exports: [SlaService, SlaSweepService]
})
export class SlaModule {}
