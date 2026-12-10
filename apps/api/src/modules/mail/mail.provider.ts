/** One outgoing message. Every field here is already rendered: the provider does not template. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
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
