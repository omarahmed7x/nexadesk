/**
 * Keeps credentials out of the request log.
 *
 * Invite, verification and reset links carry their token in the query string, and pino logs the
 * whole URL. A token in a log is a credential in a file that gets shipped, retained and read, so
 * the value is replaced before the line is written.
 */
const SENSITIVE_KEYS = ['token', 'access_token', 'refresh_token', 'code', 'invite', 'ticket', 'signature'];

export function redactUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const questionMark = url.indexOf('?');
  if (questionMark === -1) return url;

  const [path, query] = [url.slice(0, questionMark), url.slice(questionMark + 1)];
  const hashAt = query.indexOf('#');
  const hash = hashAt === -1 ? '' : query.slice(hashAt);
  const pairs = (hashAt === -1 ? query : query.slice(0, hashAt)).split('&');

  const redacted = pairs.map((pair) => {
    const equals = pair.indexOf('=');
    if (equals === -1) return pair;
    const key = decodeURIComponent(pair.slice(0, equals)).toLowerCase();
    if (!SENSITIVE_KEYS.includes(key)) return pair;
    return `${pair.slice(0, equals)}=[redacted]`;
  });

  return `${path}?${redacted.join('&')}${hash}`;
}
