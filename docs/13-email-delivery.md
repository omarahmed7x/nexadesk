# 13 — Email delivery (Resend)

**Decision:** Omar chose Resend for real email on 10 December 2026, 3:31 PM (through main). This closes D-08.

This document describes the shape email takes inside NexaDesk, and what has to be verified before any
message goes out to a real customer. No interface design changed and no logic changed outside the
email path itself.

## 0. The limits of the proof (read this before any report)

- **The trial sender in Resend (`onboarding@resend.dev`) only delivers to the mailbox of the Resend
  account owner.** Delivering to any other address needs a verified sending domain, and `MAIL_FROM`
  has to use that domain.
- What can be proven without a domain is **sending from `onboarding@resend.dev` to the account owner's
  mailbox**, and that proves the **pipeline**, not delivery to customers. Any report that says
  otherwise is wrong.
- **A 200 from the API, a `queued` row in the database, or a signed webhook sent locally — none of
  them is proof that a real email received anything.** Describing any of them as delivery is forbidden.
- The state of webhooks in production also depends on registering the endpoint in the Resend dashboard
  and setting a signature secret for it, and that needs a deployed host that does not exist yet.

## 1. The provider behind an interface

```
MailProvider (interface)
├── LogProvider      // development: writes the message text to the log, locked out of production by two locks
└── ResendProvider   // production: POST https://api.resend.com/emails
```

The service picks the provider from `MAIL_DRIVER` at start-up, and no other code knows which provider
it is. `MailProvider.send()` returns a `providerMessageId` (or null for the log), and any failure throws
`MailSendError` carrying `retryable` and `status`. Another provider (Brevo, SES, SMTP, or a separate
Laravel implementation) means a new implementation of this interface and nothing else — with no change
to the invitation or verification path.

## 2. The queue and the retries

- The queue runs on the Redis the API already uses (`REDIS_URL`), with no extra library: a `mail:queue`
  list with `LPUSH` from the producer and `BRPOPLPUSH` into the `mail:working` list in the worker.
- The worker lives inside the API (`MailWorker`), starts with `OnModuleInit` and shuts down with
  `OnModuleDestroy`.
- Every attempt is recorded in the database before and after sending. If the process dies in between,
  a message sitting in `mail:working` returns to the queue on start-up (at-least-once), and a duplicate
  delivery is better than a lost message.
- The worker runs without a request, so it determines the organization itself from the
  `organizationId` on the message and does every read and write inside `withTenantTransaction`: the
  delivery table sits under RLS like any other table, and a read without an organization context
  returns nothing at all.
- A message is put on the queue inside the request's transaction, so the worker can pick it up before
  the delivery row is committed. In that case it returns it with a two-second delay (5 attempts)
  instead of dropping it, and only after that treats it as lost.
- Backoff: 1 minute, 5 minutes, 15 minutes, 1 hour, 6 hours — 5 attempts, after which the state is
  finally `failed` and visible in the database. Errors that cannot be retried (a 400 from the provider,
  an invalid email) fail on the first attempt.
- Every message has a `dedupe_key` (for example `portal-invite:<tokenId>`), so a retry or a restart
  does not send the same message twice.

## 3. The state in the database

The `email_deliveries` table (organized, registered in `tenant-models.ts`, with an RLS policy in the
same migration):

| Column | Meaning |
|---|---|
| `status` | `queued` / `sending` / `sent` / `failed` / `abandoned` |
| `attempts` | how many attempts were made |
| `next_attempt_at` | when the next attempt is due |
| `provider`, `provider_message_id` | who sent it and the message id on their side |
| `last_error` | the last error **after redaction** (no links and no keys) |
| `sent_at`, `failed_at` | the times |

**Important:** the table stores neither the message text, nor the token, nor the API key. The text
lives on the queue (Redis) until it is sent, and is then removed (`LREM`). The token itself exists in
the database as a hash only, as before.

## 4. Tokens and keys do not reach the log

1. `LogProvider` is still locked out of production by the same two locks: the settings check rejects
   `NODE_ENV=production` with `MAIL_DRIVER=log`, and `MailService` throws if someone edits the
   environment by hand.
2. `redact-url.ts` keeps running on every URL that gets logged (`token`, `code`, `signature` … →
   `[redacted]`).
3. `ResendProvider` logs **neither** the request body nor the headers: it logs `status` and
   `provider_message_id` only. `last_error` is redacted with the same redaction function before it is
   stored.
4. The API key is read from the environment at start-up, and is never written to a log, the database
   or an API response.

## 5. Configuration (`.env` only)

```
MAIL_DRIVER=resend            # log for development, resend for production
RESEND_API_KEY=re_...         # secret, in the environment only
MAIL_FROM="NexaDesk <no-reply@<domain>>"
MAIL_REPLY_TO=support@<domain>   # optional
MAIL_WORKER_ENABLED=true      # you can turn it off if the worker runs in a separate process
```

`MAIL_DRIVER=resend` without `RESEND_API_KEY` or `MAIL_FROM` refuses to start at all (the same
philosophy as `env.ts`: an incomplete configuration does not come up).

**The sender from the platform settings (11 December 2026):** `platform_settings.mail_settings`
(`fromName`, `fromEmail`, `replyTo`) is the first source for the sender's name and address, and
`MAIL_FROM` / `MAIL_REPLY_TO` became a fallback only. `MailService` reads the settings once a minute
(a one-minute cache) and sends the identity with every message, so changing the sender takes effect
from the next message rather than from the next deploy. If reading the settings fails, the message is
sent with the fallback — a settings read never stops email.

## 6. The sending domain: SPF and DKIM

Before any message goes out to real customers, the domain has to be verified at Resend. The records
are added in DNS and differ depending on Omar's choice:

**Case (a) — the domain itself (`nexadesk.com`):**

| Type | Name | Value |
|---|---|---|
| TXT | `@` | `v=spf1 include:amazonses.com ~all` (Resend sends through SES; if the domain already has SPF, add the `include` rather than creating a second record) |
| TXT | `resend._domainkey` | the DKIM key Resend gives for the domain |
| MX | `send` | `feedback-smtp.<region>.amazonses.com` (priority 10) — for bounces |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@nexadesk.com` |

**Case (b) — under a subdomain (`mail.nexadesk.com` or `send.nexadesk.com`) — the better one:**

| Type | Name | Value |
|---|---|---|
| TXT | `send` | `v=spf1 include:amazonses.com ~all` |
| TXT | `resend._domainkey.send` | the DKIM key |
| MX | `send.send` | `feedback-smtp.<region>.amazonses.com` (10) |
| TXT | `_dmarc.send` | `v=DMARC1; p=none; rua=mailto:dmarc@nexadesk.com` |

A subdomain keeps sending reputation separate from the company's ordinary mail, and that is what we
recommend. The final values come from the domain page in Resend itself, and the shape and order above
are not a substitute for it. The check: `GET /domains` from Resend has to return `status: verified`
before `MAIL_FROM` uses the domain.

## 7. Proving delivery before the domain exists

Resend allows sending from `onboarding@resend.dev` to the account owner's own account only. This step
proves that the key works and that the queue really delivers, with no DNS at all:

1. `MAIL_DRIVER=resend`, `MAIL_FROM="NexaDesk <onboarding@resend.dev>"`.
2. Invite a test customer on the account owner's mailbox.
3. `email_deliveries.status = sent` with a `provider_message_id` present, and the message actually
   arrives.

After that, as soon as the domain is verified, only `MAIL_FROM` changes — with no change to the code.

## 8. Proving the path works without a real key

This was actually tried with a deliberately invalid key (`re_deliberately_invalid_key...`): a customer
invitation was put on the queue, the worker took it, Resend rejected it with a 401, and the row became
`failed` after one attempt (a 401 is not retryable), with `last_error` =
`resend 401: API key is invalid`, and the token did not appear in the log once.
That proves the queue, the worker, the state transition and the redaction. What still needs the real
key is delivery itself.

## 9. Delivery notifications from Resend (webhooks)

`sent` means Resend accepted the message, not that it arrived. Arrival comes from the webhook:

| Event | State in `email_deliveries` |
|---|---|
| `email.delivered` | `delivered` + `delivered_at` |
| `email.bounced` | `bounced` + `bounced_at` |
| `email.complained` | `complained` |
| any other event (opened / clicked / delivery_delayed) | acknowledged with a 200, no change |

**The route:** `POST /api/v1/webhooks/resend`, public out of necessity because Resend has no session,
so the signature is the only guard:

1. The signature is Svix-style: HMAC-SHA256 over `svix-id.svix-timestamp.raw-body`, with the secret in
   `RESEND_WEBHOOK_SECRET` (it starts with `whsec_`). The comparison uses `timingSafeEqual`, with a
   5-minute window only, so a captured request cannot be replayed.
2. The body is read raw before any JSON parser, because re-serialising changes the bytes and the
   signature no longer matches.
3. If `RESEND_WEBHOOK_SECRET` is not set, the endpoint refuses everything (503) rather than trusting
   whoever calls it.
4. The request has no tenant, and the table is under RLS, so the row lookup goes through a narrow
   function `email_delivery_by_provider_id(text)` that returns `id` and `organization_id` only, and
   the update then runs inside `withTenantTransaction`. Nothing from the payload is stored except the
   state and the time.

**Actually tried:** a request signed with `email.delivered` returned 200 with `applied: true` and the
row became `delivered` with `delivered_at` recorded; the same request with a modified body returned
401 and the row did not change.

**And that proves the receiver, not delivery:** the signature check and the state transition were
tried locally against the API, so this is evidence that the receiver does the right thing, not that
Resend actually sent the event nor that anyone's mail received anything (see §0).

## 10. What still does not exist

- a manual resend from the interface for a final failure — right now the state is visible in the
  database, and resending happens from the existing "send a new invitation" button.
- a screen for the team to see delivery states — the table exists and is indexed, and there is no
  interface on it yet.
