import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';
import { MailQueue } from './mail.queue';
import { MailWorker } from './mail.worker';

@Global()
@Module({ providers: [MailService, MailQueue, MailWorker], exports: [MailService, MailQueue] })
export class MailModule {}
