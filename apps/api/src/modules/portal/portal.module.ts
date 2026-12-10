import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { PrismaModule } from '../../database/prisma.module';
import { PortalAuthService } from './portal-auth.service';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

@Module({
  imports: [PrismaModule, AuthModule, MailModule],
  controllers: [PortalController],
  providers: [PortalService, PortalAuthService],
  exports: [PortalService]
})
export class PortalModule {}
