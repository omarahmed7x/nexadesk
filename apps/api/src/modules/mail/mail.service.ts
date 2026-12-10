import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface MailResult {
  /** False when no real message left the process (the log driver, or no driver configured). */
  delivered: boolean;
  driver: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Phase 2 mail driver.
 *
 * Real delivery (SMTP through Mailpit in development, a provider in production) is
 * wired with the queue in Phase 5. Until then the message is written to the log so the
 * reset and invitation flows are exercised end to end without pretending a mail was
 * delivered. This is stated in the Phase 2 report.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private readonly driver: string;

  constructor(config: ConfigService) {
    this.driver = config.get<string>('MAIL_DRIVER') ?? 'log';
  }

  async send(message: MailMessage): Promise<MailResult> {
    if (this.driver === 'log') {
      // Defence in depth: env validation already refuses this combination in production, and a
      // process started with a hand-edited environment must still not print a live link.
      if (process.env.NODE_ENV === 'production') {
        this.logger.error(`Refusing to write a message to the log in production (to=${message.to})`);
        throw new Error('MAIL_DRIVER=log is not allowed in production');
      }
      this.logger.log(`mail (log driver) to=${message.to} subject="${message.subject}" body="${message.text}"`);
      return { delivered: false, driver: 'log' };
    }
    this.logger.warn(`No mail driver configured for "${this.driver}"; message to ${message.to} was not sent`);
    return { delivered: false, driver: this.driver };
  }
}
