# Phase 4 report: conversations

**Date:** 10 December 2026
**Repository:** `https://github.com/omarahmed7x/nexadesk` — last commit `667820c`
**Related:** `docs/03-database.md` §4.6, `docs/07-api.md` §4 and §5, `docs/09-ui-spec.md` §9, `docs/12-rls-coverage.md`

---

## 1. Overview

Phase 4 builds the conversation inbox that runs alongside tickets: a conversation per customer, messages
stored on the server, live delivery, presence, a typing indicator, in-app notifications, attachments, and
resending a message that failed. Everything here really runs on the server and is covered by tests, and
the screens show real data from the API.

**What does not exist yet, plainly:** the customer portal. A customer currently has no way into the system
at all, and there is no `/portal` route in the API and no screen in the frontend. The portal needs a
product decision on how a customer signs in, and it is recorded as an open question.

---

## 2. The functionality that was built

### 2.1 The conversation inbox

- Four tables: `conversations`, `conversation_participants`, `conversation_messages`,
  `conversation_read_states`, each with its own isolation policy in the same migration that created it.
- The conversation list with a filter (open / closed / archived), search, "unread only", and an unread
  counter per member separately.
- Opening a conversation, sending a message, marking as read, assigning to a member, and closing. A closed
  conversation refuses any new message with `CONVERSATION_CLOSED`.
- `clientMessageId` is unique per conversation, so a resend or a reconnection stores the message once.

### 2.2 Live delivery

- Socket.IO on a namespace called `/realtime`, and the socket authenticates with the same session token the
  request uses.
- Every handler runs inside the socket's organization context, so a conversation from another organization
  returns `CONVERSATION_NOT_FOUND` on joining.
- The events: `message:new`, `message:read`, `typing`, `presence`, `conversation:updated`,
  `notification:new`.
- Joining the room happens on a `realtime:ready` event rather than on `connect`, because joining before the
  server finishes authenticating looks like it works when it does not.
- **Rooms and presence are shared between instances through Redis** (`@socket.io/redis-adapter`), and a
  member's presence is a set of socket ids in Redis under a key that expires after 12 hours and is renewed
  with `presence:ping`. The proof used two running instances on ports 4000 and 4001: a socket on the second
  instance received a message written through the first (`apps/api/scripts/cross-instance-proof.mjs`).

### 2.3 In-app notifications

- A `notifications` table with its own isolation policy, holding **a translation key and its values** rather
  than a ready-made sentence, so one row is shown in Arabic or English. It has `expires_at` for a 90-day
  retention.
- A new message in a conversation creates a notification for the participating members, the person in
  charge and anyone who opened the conversation before, **and is not sent to the sender themselves**.
- The routes: the list, the counter, marking one as read, marking all, and deleting.
- The bell in the top bar shows the counter and the latest notifications, opens the linked conversation,
  and has "mark all as read". The update is live through `notification:new`.
- The page shares a single socket between the bell and the open screen, so one tab counts as one connection
  in presence and in rooms.

### 2.4 Attachments

- The `message_attachments` table links a stored file to a message, and takes the same isolation policy as
  conversations.
- Uploading a file returns a `fileId`, sending links it to the message, and downloading passes the
  organization check before any byte goes out.
- A file uploaded in another conversation is refused on linking with `ATTACHMENT_NOT_FOUND`.

### 2.5 A message that failed

- The message leaves the editor into an outbox: the bubble appears immediately as "sending", and if the
  request fails it stays in the conversation marked "not sent" with a resend button.
- Resending uses the same `clientMessageId`, so the server stores it once even if the first request
  arrived.

---

## 3. The proof

- **API e2e:** 80 tests in 9 files, among them isolation tests between the two organizations for every new
  table, a test that a message written over REST reaches an open socket, and a test that reads the presence
  keys from Redis itself.
- **A unit test:** comparing the list of tables that have isolation against the Prisma schema, so any new
  table that is forgotten fails the test.
- **A two-instance proof:** `apps/api/scripts/cross-instance-proof.mjs` running against two real instances.
- **Real screenshots:** 44 to 47 (the inbox), 48 to 49 (the typing indicator and live delivery), 50 to 52
  (the bell: Arabic / English / mobile), 53 to 55 (attachments), 56 to 57 (the failed message and
  resending it). Every screenshot was checked visually before it was sent.

---

## 4. Decisions and things that have to be said

1. **The customer portal is deferred behind an open decision.** A customer has no way in, there are no
   `portal.*` permissions in the permission catalogue, and the organization context requires a membership.
   The options on the table: a real customer account linked to their row in `customers`, a one-time email
   sign-in link, or deferring the portal past the first version as `docs/11-decisions-needed.md` says. No
   portal code was written.
2. **`ticket:updated` and `sla:warning` are not implemented**, because they need the SLA engine in phase 5.
3. **Email still only writes to the log** (the log driver), so any email notification or sign-in link does
   not leave the server before phase 5.
4. **The local database here took the attachments migration by hand** with the row recorded in
   `_prisma_migrations`. On a new database `prisma migrate deploy` applies the same file normally.
5. **`docker compose` has still not run in this environment**; the runs here were direct against local
   PostgreSQL and Redis.

---

## 5. The next step

The customer portal after the decision on how customers sign in, and after it phase 5: the SLA engine,
working hours, the knowledge base and customer satisfaction.
