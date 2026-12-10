#!/usr/bin/env node
/**
 * Audits the stored SLA state of every open ticket against the rule the engine applies.
 *
 * The screen shows the stored state, so a row written by a seed script or by hand can display a
 * state the application would never produce. Two kinds of finding:
 *
 *   impossible - no clock reading explains the stored state (for example "met" on a ticket that
 *                is not resolved). A seed wrote this row. The script exits 1.
 *   stale      - the state is behind the clock but the sweep would correct it (a deadline passed
 *                while the row still says "ok"). Informational only.
 *
 * Usage: DATABASE_URL=... node scripts/audit-sla-states.mjs [--json]
 */
import { PrismaClient } from '@prisma/client';
import { evaluateSla } from '../dist/modules/sla/sla-state.js';

const prisma = new PrismaClient();
const now = new Date();
const asJson = process.argv.includes('--json');

const OPEN_STATUSES = ['open', 'in_progress', 'pending'];

const rows = await prisma.$queryRawUnsafe(`
  SELECT s.id, s.state, s.first_response_at, s.resolution_due_at, s.first_response_due_at,
         s.resolved_at, s.paused_at, t.ticket_number, t.status, o.name AS organization
  FROM sla_tracking s
  JOIN tickets t ON t.id = s.ticket_id
  JOIN organizations o ON o.id = s.organization_id
  WHERE t.deleted_at IS NULL
`);

const findings = [];
for (const row of rows) {
  const stored = row.state;
  const expected = evaluateSla(
    {
      firstResponseDueAt: row.first_response_due_at,
      resolutionDueAt: row.resolution_due_at,
      firstResponseAt: row.first_response_at,
      resolvedAt: row.resolved_at
    },
    now
  );

  // "met" is the engine's word for a resolved ticket. On an open one it can only come from a
  // hand-written row, which is exactly what this check exists to catch.
  if (stored === 'met' && row.resolved_at === null) {
    findings.push({ kind: 'impossible', ticket: row.ticket_number, organization: row.organization, stored, expected: expected.state, why: 'met on an unresolved ticket' });
    continue;
  }
  if (stored === 'breached' && expected.state !== 'breached') {
    findings.push({ kind: 'impossible', ticket: row.ticket_number, organization: row.organization, stored, expected: expected.state, why: 'breached while no deadline has passed unmet' });
    continue;
  }
  if (stored !== 'breached' && expected.state === 'breached' && !row.paused_at) {
    findings.push({ kind: 'stale', ticket: row.ticket_number, organization: row.organization, stored, expected: expected.state, why: 'deadline passed while the row still shows the old state' });
    continue;
  }
  if (row.status === 'resolved' || row.status === 'closed') {
    if (stored !== 'met') {
      findings.push({ kind: 'stale', ticket: row.ticket_number, organization: row.organization, stored, expected: 'met', why: 'finished ticket whose state the sweep has not stamped yet' });
    }
  }
}

await prisma.$disconnect();

const impossible = findings.filter((finding) => finding.kind === 'impossible');
const stale = findings.filter((finding) => finding.kind === 'stale');

if (asJson) {
  console.log(JSON.stringify({ checked: rows.length, impossible, stale }, null, 2));
} else {
  console.log(`checked ${rows.length} SLA rows`);
  for (const finding of findings) {
    console.log(`${finding.kind.padEnd(10)} ${finding.ticket.padEnd(14)} stored=${finding.stored} expected=${finding.expected} - ${finding.why}`);
  }
  console.log(`${impossible.length} impossible, ${stale.length} stale`);
}

process.exit(impossible.length === 0 ? 0 : 1);
