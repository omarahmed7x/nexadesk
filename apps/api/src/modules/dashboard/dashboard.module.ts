import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CsatModule } from '../csat/csat.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [PrismaModule, CsatModule],
  controllers: [DashboardController],
  providers: [DashboardService]
})
export class DashboardModule {}
