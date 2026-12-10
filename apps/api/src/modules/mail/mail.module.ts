import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';
import { MailQueue } from './mail.queue';
import { MailWorker } from './mail.worker';
import { ResendWebhookController } from './resend-webhook.controller';
import { ResendWebhookService } from './resend-webhook.service';

@Global()
@Module({
  controllers: [ResendWebhookController],
  providers: [MailService, MailQueue, MailWorker, ResendWebhookService],
  exports: [MailService, MailQueue]
})
export class MailModule {}
