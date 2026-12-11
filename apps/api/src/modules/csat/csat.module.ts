import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { MailModule } from '../mail/mail.module';
import { SettingsModule } from '../settings/settings.module';
import { CsatService } from './csat.service';

@Module({
  imports: [PrismaModule, MailModule, SettingsModule],
  providers: [CsatService],
  exports: [CsatService]
})
export class CsatModule {}
