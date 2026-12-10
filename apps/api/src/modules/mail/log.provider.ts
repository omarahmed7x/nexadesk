import { Injectable, Logger } from '@nestjs/common';
import { MailMessage, MailProvider, MailProviderResult } from './mail.provider';

/**
 * Development provider: writes the message to the log so the invite and reset flows can be
 * exercised end to end without pretending anything was delivered.
 *
 * This is the only provider that writes a body (and the single-use link inside it) anywhere.
 * Production cannot boot with it: the environment check refuses NODE_ENV=production with
 * MAIL_DRIVER=log, and this class refuses again if a hand-edited environment gets that far.
 */
@Injectable()
export class LogMailProvider implements MailProvider {
  readonly name = 'log';
  private readonly logger = new Logger('Mail');

  async send(message: MailMessage): Promise<MailProviderResult> {
    if (process.env.NODE_ENV === 'production') {
      this.logger.error(`Refusing to write a message to the log in production (to=${message.to})`);
      throw new Error('MAIL_DRIVER=log is not allowed in production');
    }
    this.logger.log(`mail (log driver) to=${message.to} subject="${message.subject}" body="${message.text}"`);
    return { providerMessageId: null };
  }
}
