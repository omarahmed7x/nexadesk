import { ConfigService } from '@nestjs/config';
import { ResendMailProvider } from './resend.provider';
import { MailSendError } from './mail.provider';

const config = (values: Record<string, string | undefined>): ConfigService =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const message = { to: 'someone@example.test', subject: 'NexaDesk portal invitation', text: 'Open /portal/accept?token=secret-token' };

describe('ResendMailProvider', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('posts the message and returns the provider id', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    global.fetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ id: 'resend-123' }), { status: 200 });
    }) as typeof fetch;

    const provider = new ResendMailProvider(
      config({ RESEND_API_KEY: 're_test_key', MAIL_FROM: 'NexaDesk <onboarding@resend.dev>', MAIL_REPLY_TO: 'support@nexadesk.dev' })
    );
    const result = await provider.send(message);

    expect(result).toEqual({ providerMessageId: 'resend-123' });
    expect(seen).not.toBeNull();
    const { url, init } = seen as unknown as { url: string; init: RequestInit };
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test_key');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ from: 'NexaDesk <onboarding@resend.dev>', to: ['someone@example.test'], reply_to: 'support@nexadesk.dev' });
  });

  it('uses the sender the platform settings chose, over the environment', async () => {
    let seen: RequestInit | null = null;
    global.fetch = (async (_url: string, init: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify({ id: 'resend-456' }), { status: 200 });
    }) as typeof fetch;

    const provider = new ResendMailProvider(
      config({ RESEND_API_KEY: 're_test_key', MAIL_FROM: 'NexaDesk <onboarding@resend.dev>', MAIL_REPLY_TO: 'support@nexadesk.dev' })
    );
    await provider.send({ ...message, from: 'NexaDesk Support <no-reply@nexadesk.dev>', replyTo: null });

    const body = JSON.parse((seen as unknown as RequestInit).body as string);
    expect(body.from).toBe('NexaDesk Support <no-reply@nexadesk.dev>');
    // A null replyTo on the message means the settings said so, and the env value is not used.
    expect(body.reply_to).toBeUndefined();
  });

  it('marks a rate limit as worth retrying', async () => {
    global.fetch = (async () => new Response(JSON.stringify({ message: 'Too many requests' }), { status: 429 })) as typeof fetch;
    const provider = new ResendMailProvider(config({ RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' }));
    await expect(provider.send(message)).rejects.toMatchObject({ retryable: true, status: 429 });
  });

  it('marks a rejected address as final, so it is not retried five times', async () => {
    global.fetch = (async () => new Response(JSON.stringify({ message: 'Invalid `to` field' }), { status: 422 })) as typeof fetch;
    const provider = new ResendMailProvider(config({ RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' }));
    await expect(provider.send(message)).rejects.toMatchObject({ retryable: false, status: 422 });
  });

  it('treats a network failure as worth retrying', async () => {
    global.fetch = (async () => {
      throw new Error('socket hang up');
    }) as typeof fetch;
    const provider = new ResendMailProvider(config({ RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' }));
    const caught = await provider.send(message).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(MailSendError);
    expect((caught as MailSendError).retryable).toBe(true);
  });

  it('refuses to run without its configuration instead of pretending to send', async () => {
    const provider = new ResendMailProvider(config({}));
    await expect(provider.send(message)).rejects.toMatchObject({ retryable: false });
  });

  it('never puts the body or the key in the error it raises', async () => {
    global.fetch = (async () => new Response('server exploded', { status: 500 })) as typeof fetch;
    const provider = new ResendMailProvider(config({ RESEND_API_KEY: 're_secret_key_value', MAIL_FROM: 'a@b.c' }));
    const caught = (await provider.send(message).catch((error: unknown) => error)) as MailSendError;
    expect(caught.message).not.toContain('re_secret_key_value');
    expect(caught.message).not.toContain('secret-token');
  });
});
