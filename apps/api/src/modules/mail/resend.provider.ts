import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailMessage, MailProvider, MailProviderResult, MailSendError } from './mail.provider';

interface ResendErrorBody {
  message?: string;
  name?: string;
}

/**
 * Resend over plain fetch (docs/13-email-delivery.md). No SDK: the API surface used here is one
 * POST, and a dependency is one more thing to keep current.
 *
 * What is never logged: the API key, the request body (it carries the single-use link) and the
 * recipient's address in full. Failures keep the provider's status and message, redacted.
 */
@Injectable()
export class ResendMailProvider implements MailProvider {
  readonly name = 'resend';
  private readonly logger = new Logger('Mail');
  private readonly endpoint = 'https://api.resend.com/emails';

  constructor(private readonly config: ConfigService) {}

  async send(message: MailMessage): Promise<MailProviderResult> {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    // The sender comes from the platform settings when they name one, so changing it is a setting
    // change and not a redeploy. The environment stays the fallback.
    const from = message.from ?? this.config.get<string>('MAIL_FROM');
    if (!apiKey || !from) {
      throw new MailSendError('Resend is not configured (RESEND_API_KEY or MAIL_FROM is missing)', false);
    }

    // `null` on the message means the settings said "no reply-to"; `undefined` means the settings
    // did not say, so the environment decides.
    const replyTo = message.replyTo === undefined ? this.config.get<string>('MAIL_REPLY_TO') : message.replyTo;
    let response: Response;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(replyTo ? { reply_to: replyTo } : {})
        })
      });
    } catch (caught) {
      // A network failure is worth another try; the message never reached Resend.
      throw new MailSendError(`network error: ${(caught as Error).message}`, true);
    }

    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { id?: string };
      return { providerMessageId: body.id ?? null };
    }

    const text = await response.text().catch(() => '');
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text) as ResendErrorBody;
      detail = parsed.message ?? detail;
    } catch {
      // Not JSON: keep the truncated text.
    }
    // 429 and 5xx are transient; anything else is a configuration or address problem that a
    // retry would repeat.
    const retryable = response.status === 429 || response.status >= 500;
    this.logger.warn(`resend refused a message: status=${response.status} retryable=${retryable}`);
    throw new MailSendError(`resend ${response.status}: ${detail}`, retryable, response.status);
  }
}
