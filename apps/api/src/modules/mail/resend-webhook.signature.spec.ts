import { createHmac } from 'node:crypto';
import { TOLERANCE_SECONDS, verifySignature, WebhookSignatureError } from './resend-webhook.signature';

const secret = `whsec_${Buffer.from('test-signing-secret').toString('base64')}`;
const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
const body = JSON.stringify({ type: 'email.delivered', data: { email_id: 'abc-123' } });
const now = Date.UTC(2026, 11, 10, 12, 0, 0);

const sign = (id: string, timestamp: string, payload = body): string =>
  `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64')}`;

const headers = (id: string, timestamp: string, signature: string) => ({ id, timestamp, signature });

describe('Resend webhook signature', () => {
  const timestamp = String(Math.floor(now / 1000));

  it('accepts a correctly signed body', () => {
    expect(() => verifySignature(secret, headers('msg_1', timestamp, sign('msg_1', timestamp)), body, now)).not.toThrow();
  });

  it('accepts the signature when the header carries more than one version', () => {
    const signature = `v2,somethingelse ${sign('msg_1', timestamp)}`;
    expect(() => verifySignature(secret, headers('msg_1', timestamp, signature), body, now)).not.toThrow();
  });

  it('rejects a body that was changed after signing', () => {
    const tampered = body.replace('abc-123', 'abc-999');
    expect(() => verifySignature(secret, headers('msg_1', timestamp, sign('msg_1', timestamp)), tampered, now)).toThrow(
      WebhookSignatureError
    );
  });

  it('rejects a replayed request once the timestamp is too old', () => {
    const old = String(Math.floor(now / 1000) - TOLERANCE_SECONDS - 1);
    expect(() => verifySignature(secret, headers('msg_1', old, sign('msg_1', old)), body, now)).toThrow(/tolerance/);
  });

  it('rejects a signature made with another secret', () => {
    const otherKey = Buffer.from('a-different-secret');
    const signature = `v1,${createHmac('sha256', otherKey).update(`msg_1.${timestamp}.${body}`).digest('base64')}`;
    expect(() => verifySignature(secret, headers('msg_1', timestamp, signature), body, now)).toThrow(/does not match/);
  });

  it('rejects a request with no signature headers at all', () => {
    expect(() => verifySignature(secret, headers(undefined as unknown as string, timestamp, 'v1,x'), body, now)).toThrow(
      /missing signature/
    );
  });
});
