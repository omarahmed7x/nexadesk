import { AuthService } from './auth.service';

/**
 * TST-01: the sign-in rules of the authentication service, without a database.
 *
 * The e2e suites prove these paths end to end; this suite exists so a regression fails in seconds
 * instead of after a database is migrated. Every case here is a rule stated in docs/04 and
 * docs/06, not an implementation detail.
 */
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA';

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  locale: string | null;
  passwordHash: string;
  failedLoginCount: number;
  lockedUntil: Date | null;
  status: string;
  emailVerifiedAt: Date | null;
  deletedAt: Date | null;
}

const aUser = (overrides: Partial<UserRow> = {}): UserRow => ({
  id: 'user-1',
  email: 'owner@example.com',
  fullName: 'Owner',
  locale: 'ar',
  passwordHash: 'stored-hash',
  failedLoginCount: 0,
  lockedUntil: null,
  status: 'active',
  emailVerifiedAt: new Date('2026-12-01T00:00:00Z'),
  deletedAt: null,
  ...overrides
});

const aMembership = () => ({
  id: 'membership-1',
  role: { id: 'role-1', key: 'owner' },
  organization: { id: 'org-1', name: 'Nile Textiles', slug: 'nile', status: 'active' }
});

function build(user: UserRow | null) {
  const prisma = {
    unscoped: {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue(user)
      }
    },
    withUserScope: jest.fn((_userId: string, run: (tx: unknown) => unknown) =>
      run({ membership: { findMany: jest.fn().mockResolvedValue([aMembership()]) } })
    )
  };
  const passwords = { verify: jest.fn().mockResolvedValue(true), hash: jest.fn() };
  const sessions = { rotate: jest.fn(), create: jest.fn().mockResolvedValue({ accessToken: 'a', refreshToken: 'r' }) };
  const tokens = { issue: jest.fn().mockResolvedValue({ accessToken: 'a', refreshToken: 'r' }) };
  const mail = { send: jest.fn() };
  const config = { get: jest.fn() };

  const service = new AuthService(
    prisma as never,
    passwords as never,
    sessions as never,
    tokens as never,
    mail as never,
    config as never
  );
  // The token pair is not what these cases are about, and issuing one needs a session store.
  const issued = { accessToken: 'access', refreshToken: 'refresh' };
  (service as unknown as { issueTokens: () => Promise<unknown> }).issueTokens = jest.fn().mockResolvedValue(issued);

  return { service, prisma, passwords, issued };
}

const meta = { ip: '127.0.0.1', userAgent: 'jest' };

describe('AuthService sign-in', () => {
  it('answers an unknown address with the same code as a wrong password, and still spends the hash check', async () => {
    const { service, passwords } = build(null);

    await expect(service.login({ email: 'nobody@example.com', password: 'whatever' } as never, meta)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_CREDENTIALS' })
    });
    // The timing equalisation is the point: a missing account must cost the same as a wrong password.
    expect(passwords.verify).toHaveBeenCalledWith('whatever', DUMMY_HASH);
  });

  it('refuses a locked account before it checks the password', async () => {
    const { service, passwords } = build(aUser({ lockedUntil: new Date(Date.now() + 60_000) }));

    await expect(service.login({ email: 'owner@example.com', password: 'secret' } as never, meta)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACCOUNT_LOCKED' })
    });
    expect(passwords.verify).not.toHaveBeenCalled();
  });

  it('counts a wrong password and locks on the fifth failure', async () => {
    const { service, prisma, passwords } = build(aUser({ failedLoginCount: 4 }));
    passwords.verify.mockResolvedValue(false);

    await expect(service.login({ email: 'owner@example.com', password: 'wrong' } as never, meta)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'INVALID_CREDENTIALS' })
    });

    const update = prisma.unscoped.user.update.mock.calls[0][0] as { data: { failedLoginCount: number; lockedUntil: Date | null } };
    expect(update.data.failedLoginCount).toBe(5);
    expect(update.data.lockedUntil).toBeInstanceOf(Date);
    expect(update.data.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });

  it('does not lock below the threshold', async () => {
    const { service, prisma, passwords } = build(aUser({ failedLoginCount: 1 }));
    passwords.verify.mockResolvedValue(false);

    await expect(service.login({ email: 'owner@example.com', password: 'wrong' } as never, meta)).rejects.toBeDefined();

    const update = prisma.unscoped.user.update.mock.calls[0][0] as { data: { failedLoginCount: number; lockedUntil: Date | null } };
    expect(update.data.failedLoginCount).toBe(2);
    expect(update.data.lockedUntil).toBeNull();
  });

  it('refuses a correct password on an unconfirmed address and issues nothing', async () => {
    const { service } = build(aUser({ emailVerifiedAt: null }));

    await expect(service.login({ email: 'owner@example.com', password: 'secret' } as never, meta)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'EMAIL_NOT_VERIFIED' })
    });
  });

  it('refuses a suspended account', async () => {
    const { service } = build(aUser({ status: 'suspended' }));

    await expect(service.login({ email: 'owner@example.com', password: 'secret' } as never, meta)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACCOUNT_DISABLED' })
    });
  });

  it('signs in a confirmed, active account and clears the failure counters', async () => {
    const { service, prisma, issued } = build(aUser({ failedLoginCount: 3 }));

    const result = await service.login({ email: 'owner@example.com', password: 'secret' } as never, meta);

    expect(result).toBe(issued);
    const update = prisma.unscoped.user.update.mock.calls[0][0] as { data: { failedLoginCount: number; lockedUntil: Date | null } };
    expect(update.data.failedLoginCount).toBe(0);
    expect(update.data.lockedUntil).toBeNull();
  });
});
