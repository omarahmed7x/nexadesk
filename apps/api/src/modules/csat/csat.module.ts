import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { MailModule } from '../mail/mail.module';
import { CsatService } from './csat.service';

@Module({
  imports: [PrismaModule, MailModule],
  providers: [CsatService],
  exports: [CsatService]
})
export class CsatModule {}
