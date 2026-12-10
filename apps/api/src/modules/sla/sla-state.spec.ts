import { evaluateSla } from './sla-state';

const at = (iso: string): Date => new Date(iso);
const targets = (over: Partial<Parameters<typeof evaluateSla>[0]> = {}) => ({
  firstResponseDueAt: at('2026-12-10T10:00:00Z'),
  resolutionDueAt: at('2026-12-11T10:00:00Z'),
  firstResponseAt: null,
  resolvedAt: null,
  ...over
});

describe('SLA state', () => {
  it('is on track while both deadlines are far away', () => {
    const result = evaluateSla(targets(), at('2026-12-10T08:00:00Z'));
    expect(result.state).toBe('ok');
    expect(result.breach).toBeNull();
    expect(result.nextCheckAt?.toISOString()).toBe('2026-12-10T10:00:00.000Z');
  });

  it('turns at risk inside the warning window without counting a breach', () => {
    const result = evaluateSla(targets(), at('2026-12-10T09:30:00Z'));
    expect(result.state).toBe('at_risk');
    expect(result.breach).toBeNull();
  });

  it('breaches the first response once its deadline passes, and keeps watching the resolution', () => {
    const result = evaluateSla(targets(), at('2026-12-10T10:45:00Z'));
    expect(result.state).toBe('breached');
    expect(result.breach).toBe('first_response');
    expect(result.minutesOver).toBe(45);
    expect(result.nextCheckAt?.toISOString()).toBe('2026-12-11T10:00:00.000Z');
  });

  it('moves to the resolution deadline once the first reply happened', () => {
    const result = evaluateSla(targets({ firstResponseAt: at('2026-12-10T09:00:00Z') }), at('2026-12-11T09:30:00Z'));
    expect(result.state).toBe('at_risk');
    expect(result.nextCheckAt?.toISOString()).toBe('2026-12-11T10:00:00.000Z');
  });

  it('breaches the resolution when it passes, and stops watching', () => {
    const result = evaluateSla(
      targets({ firstResponseAt: at('2026-12-10T09:00:00Z') }),
      at('2026-12-11T12:00:00Z')
    );
    expect(result.state).toBe('breached');
    expect(result.breach).toBe('resolution');
    expect(result.minutesOver).toBe(120);
    expect(result.nextCheckAt).toBeNull();
  });

  it('is met when resolved inside the resolution deadline, whatever the first-response one did', () => {
    const result = evaluateSla(
      targets({ firstResponseAt: at('2026-12-11T09:00:00Z'), resolvedAt: at('2026-12-11T09:30:00Z') }),
      at('2026-12-13T09:00:00Z')
    );
    expect(result.state).toBe('met');
    expect(result.breach).toBeNull();
    expect(result.nextCheckAt).toBeNull();
  });

  it('is a resolution breach when the ticket is closed after the resolution deadline', () => {
    const result = evaluateSla(
      targets({ firstResponseAt: at('2026-12-11T09:00:00Z'), resolvedAt: at('2026-12-12T09:00:00Z') }),
      at('2026-12-13T09:00:00Z')
    );
    expect(result.state).toBe('breached');
    expect(result.breach).toBe('resolution');
    expect(result.minutesOver).toBeGreaterThan(0);
    expect(result.nextCheckAt).toBeNull();
  });
});
