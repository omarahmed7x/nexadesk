import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { PrismaModule } from '../../database/prisma.module';
import { PortalAuthService } from './portal-auth.service';
import { PortalController } from './portal.controller';
import { PortalTicketsService } from './portal-tickets.service';
import { PortalService } from './portal.service';
import { TicketsModule } from '../tickets/tickets.module';

@Module({
  imports: [PrismaModule, AuthModule, MailModule, TicketsModule],
  controllers: [PortalController],
  providers: [PortalService, PortalAuthService, PortalTicketsService],
  exports: [PortalService]
})
export class PortalModule {}
