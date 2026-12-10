import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { SlaService } from './sla.service';

@Module({
  imports: [PrismaModule],
  providers: [SlaService],
  exports: [SlaService]
})
export class SlaModule {}
