import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformController } from './platform.controller';
import { PlatformPrismaService } from './platform-prisma.service';
import { PlatformService } from './platform.service';

/**
 * Platform administration. The cross-tenant client lives here and nowhere else
 * (docs/04-security.md T-21), and AuthModule is imported for the password, session and token
 * services the separate sign-in needs.
 */
@Module({
  imports: [AuthModule],
  controllers: [PlatformController],
  providers: [PlatformService, PlatformPrismaService, PlatformAuditService],
  exports: [PlatformService]
})
export class PlatformModule {}
