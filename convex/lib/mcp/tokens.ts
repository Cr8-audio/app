/**
 * Personal access tokens for the MCP server. Pure, so it can be unit-tested.
 */

export const TOKEN_PREFIX = 'cr8_pat_';
const TOKEN_BODY_LENGTH = 40; // about 238 bits of base62
const ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/** Shown next to a token so people can tell theirs apart. */
export const VISIBLE_PREFIX_LENGTH = TOKEN_PREFIX.length + 4;

export const MAX_ACTIVE_TOKENS = 10;
export const MAX_TOKEN_NAME_LENGTH = 60;

/** Requests one token may make per window before getting 429s. */
export const RATE_LIMIT = { requests: 120, windowMs: 60_000 };

export function generateToken(
  getRandomValues: (array: Uint8Array) => Uint8Array = (array) =>
    crypto.getRandomValues(array),
): string {
  let body = '';
  while (body.length < TOKEN_BODY_LENGTH) {
    for (const byte of getRandomValues(new Uint8Array(TOKEN_BODY_LENGTH * 2))) {
      // 248 is the largest multiple of 62 below 256: no modulo bias.
      if (byte < 248) body += ALPHABET[byte % 62];
      if (body.length === TOKEN_BODY_LENGTH) break;
    }
  }
  return TOKEN_PREFIX + body;
}

/** Cheap shape check before touching the database. */
export function looksLikeToken(value: string): boolean {
  return new RegExp(`^${TOKEN_PREFIX}[0-9A-Za-z]{${TOKEN_BODY_LENGTH}}$`).test(
    value,
  );
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** The bearer token in an Authorization header, or null. */
export function bearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match ? match[1] : null;
}

/**
 * Fixed-window rate limiting: the window's new start and count, and whether
 * this request is allowed.
 */
export function nextRateWindow(
  state: { windowStart?: number; windowCount?: number },
  now: number,
  limit = RATE_LIMIT,
) {
  const inWindow =
    state.windowStart !== undefined && now - state.windowStart < limit.windowMs;
  const windowStart = inWindow ? state.windowStart! : now;
  const windowCount = (inWindow ? (state.windowCount ?? 0) : 0) + 1;
  return {
    windowStart,
    windowCount,
    allowed: windowCount <= limit.requests,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((windowStart + limit.windowMs - now) / 1000),
    ),
  };
}
