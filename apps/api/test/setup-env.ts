/**
 * The end-to-end suite registers hundreds of organizations and signs in constantly, all from one
 * client address, which is exactly the pattern the per-IP limits on the auth endpoints exist to
 * stop. Without this file the suite would throttle itself.
 *
 * These are defaults, not overrides: anything already in the environment wins, so a run that wants
 * to exercise the limiter can still set a small value.
 */
const raised: Record<string, string> = {
  RATE_LIMIT_AUTH_LOGIN_IP_MAX: '100000',
  RATE_LIMIT_AUTH_REGISTER_IP_MAX: '100000',
  RATE_LIMIT_AUTH_FORGOT_IP_MAX: '100000',
  RATE_LIMIT_AUTH_FORGOT_EMAIL_MAX: '100000',
  RATE_LIMIT_AUTH_RESEND_IP_MAX: '100000'
};

for (const [key, value] of Object.entries(raised)) {
  if (process.env[key] === undefined) process.env[key] = value;
}
