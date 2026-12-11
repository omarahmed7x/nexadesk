/**
 * Builds an absolute link for a mail body. A relative path in an email is not a link at all: no
 * scheme, no host, nothing to tap.
 *
 * If APP_URL is unusable the path is returned unchanged rather than throwing, so a bad setting
 * cannot stop an invite from being recorded - but that case is a configuration error, and the
 * env check keeps APP_URL a valid URL.
 */
export function absoluteLink(appUrl: string, path: string): string {
  try {
    // Joined by hand rather than with `new URL(path, base)`, because a root-absolute path would
    // drop a prefix the operator put in APP_URL, and that prefix is where the app is served.
    const base = appUrl.replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return path;
    return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  } catch {
    return path;
  }
}

/** One outgoing message. Every field here is already rendered: the provider does not template. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /**
   * The sender the platform settings chose for this message, as `Name <address>`. Falls back to
   * MAIL_FROM when the settings row does not name one (docs/13-email-delivery.md §5).
   */
  from?: string;
  /** Falls back to MAIL_REPLY_TO. */
  replyTo?: string | null;
}

/** What a provider gives back once it has accepted the message. */
export interface MailProviderResult {
  /** The provider's own id for this message, or null when nothing left the process. */
  providerMessageId: string | null;
}

/**
 * The whole of what NexaDesk needs from a mail service (docs/13-email-delivery.md §1).
 *
 * A second provider (Brevo, SES, SMTP, or a separate implementation in another stack) is a new
 * implementation of this interface and nothing else: the invite flow, the queue and the stored
 * delivery states do not know which one is running.
 */
export interface MailProvider {
  readonly name: string;
  send(message: MailMessage): Promise<MailProviderResult>;
}

/** A provider failure, split into the part that decides whether a retry is worth anything. */
export class MailSendError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number
  ) {
    super(message);
    this.name = 'MailSendError';
  }
}
