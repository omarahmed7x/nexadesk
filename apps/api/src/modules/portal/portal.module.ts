import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { PrismaModule } from '../../database/prisma.module';
import { PortalAuthService } from './portal-auth.service';
import { PortalController } from './portal.controller';
import { PortalTicketsService } from './portal-tickets.service';
import { PortalKnowledgeService } from './portal-knowledge.service';
import { PortalService } from './portal.service';
import { TicketsModule } from '../tickets/tickets.module';
import { CsatModule } from '../csat/csat.module';
import { RedisModule } from '../../database/redis.module';
import { RateLimitService } from '../../common/rate-limit.service';

@Module({
  imports: [PrismaModule, AuthModule, MailModule, TicketsModule, RedisModule, CsatModule],
  controllers: [PortalController],
  providers: [PortalService, PortalAuthService, PortalTicketsService, PortalKnowledgeService, RateLimitService],
  exports: [PortalService]
})
export class PortalModule {}
