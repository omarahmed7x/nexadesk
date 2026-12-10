import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SignatureHeaders {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
}

export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebhookSignatureError';
  }
}

/** Five minutes: enough for clock skew, short enough that a captured request cannot be replayed later. */
export const TOLERANCE_SECONDS = 300;

/**
 * Resend signs webhooks the way Svix does: base64 HMAC-SHA256 over `id.timestamp.body`, sent in
 * the `svix-*` headers, with the secret prefixed `whsec_`.
 *
 * Everything here runs on the raw body: parsing first and re-serialising would change the bytes
 * and the signature would never match.
 */
export function verifySignature(
  secret: string,
  headers: SignatureHeaders,
  rawBody: string,
  now = Date.now()
): void {
  if (!headers.id || !headers.timestamp || !headers.signature) {
    throw new WebhookSignatureError('missing signature headers');
  }
  const timestamp = Number(headers.timestamp);
  if (!Number.isFinite(timestamp)) throw new WebhookSignatureError('bad timestamp');
  if (Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS) {
    throw new WebhookSignatureError('timestamp outside the tolerance window');
  }

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${headers.id}.${headers.timestamp}.${rawBody}`).digest();

  // The header may carry several space-separated versions (v1,base64 v2,base64).
  const candidates = headers.signature
    .split(' ')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => Buffer.from(part.slice(3), 'base64'));

  const matches = candidates.some((candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected));
  if (!matches) throw new WebhookSignatureError('signature does not match');
}
