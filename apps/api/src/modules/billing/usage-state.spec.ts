import { usageState } from './usage-state';

describe('usageState', () => {
  it('is ok well below the limit', () => {
    expect(usageState(1, 3)).toEqual({ used: 1, limit: 3, percent: 33, level: 'ok', over: false });
  });

  it('warns at 80 percent and stays a warning just under 95', () => {
    expect(usageState(8, 10).level).toBe('warning');
    expect(usageState(4, 5)).toMatchObject({ percent: 80, level: 'warning' });
    expect(usageState(94, 100).level).toBe('warning');
  });

  it('is critical from 95 percent', () => {
    expect(usageState(95, 100)).toMatchObject({ percent: 95, level: 'critical' });
    expect(usageState(100, 100)).toMatchObject({ percent: 100, level: 'critical', over: false });
  });

  it('caps the bar at 100 but still reports going over the limit', () => {
    expect(usageState(120, 100)).toEqual({ used: 120, limit: 100, percent: 100, level: 'critical', over: true });
  });

  it('treats a zero limit as no limit rather than a division by zero', () => {
    expect(usageState(5, 0)).toEqual({ used: 5, limit: 0, percent: 0, level: 'ok', over: false });
  });
});
