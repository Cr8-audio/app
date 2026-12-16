/**
 * Personal access tokens that let AI clients (Claude, Codex, …) use the
 * Crate MCP server as you. Create and revoke them in Settings; only a hash
 * is stored, so a token is shown once.
 */
import { getAuthUserId } from '@convex-dev/auth/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from './_generated/server';
import {
  MAX_ACTIVE_TOKENS,
  MAX_TOKEN_NAME_LENGTH,
  VISIBLE_PREFIX_LENGTH,
  generateToken,
  hashToken,
  nextRateWindow,
} from './lib/mcp/tokens';

const vScope = v.union(v.literal('read'), v.literal('write'));

/** The signed-in user's tokens that still work, newest first. */
export const listTokens = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const tokens = await ctx.db
      .query('mcp_tokens')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    return tokens
      .filter((token) => token.revokedAt === undefined)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((token) => ({
        _id: token._id,
        name: token.name,
        prefix: token.prefix,
        scope: token.scope,
        createdAt: token.createdAt,
        lastUsedAt: token.lastUsedAt ?? null,
      }));
  },
});

async function insertToken(
  ctx: MutationCtx,
  args: {
    userId: Id<'users'>;
    name: string;
    scope: 'read' | 'write';
    tokenHash: string;
    prefix: string;
  },
) {
  const name = args.name.trim();
  if (!name || name.length > MAX_TOKEN_NAME_LENGTH) {
    throw new ConvexError(
      `Give the token a name of 1-${MAX_TOKEN_NAME_LENGTH} characters`,
    );
  }
  const active = (
    await ctx.db
      .query('mcp_tokens')
      .withIndex('by_user', (q) => q.eq('userId', args.userId))
      .collect()
  ).filter((token) => token.revokedAt === undefined);
  if (active.length >= MAX_ACTIVE_TOKENS) {
    throw new ConvexError(
      `You can have ${MAX_ACTIVE_TOKENS} tokens at a time; revoke one first`,
    );
  }
  return await ctx.db.insert('mcp_tokens', {
    ...args,
    name,
    createdAt: Date.now(),
  });
}

export const storeToken = internalMutation({
  args: {
    userId: v.id('users'),
    name: v.string(),
    scope: vScope,
    tokenHash: v.string(),
    prefix: v.string(),
  },
  handler: insertToken,
});

/**
 * Create a token for the signed-in user. The token is returned once and
 * never stored. Generated in an action, which has real randomness.
 */
export const createToken = action({
  args: { name: v.string(), scope: vScope },
  handler: async (ctx, { name, scope }): Promise<{ token: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');
    const token = generateToken();
    await ctx.runMutation(internal.mcpTokens.storeToken, {
      userId,
      name,
      scope,
      tokenHash: await hashToken(token),
      prefix: token.slice(0, VISIBLE_PREFIX_LENGTH),
    });
    return { token };
  },
});

export const revokeToken = mutation({
  args: { tokenId: v.id('mcp_tokens') },
  handler: async (ctx, { tokenId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError('Not authenticated');
    const token = await ctx.db.get(tokenId);
    if (!token || token.userId !== userId) {
      throw new ConvexError('Token not found');
    }
    if (token.revokedAt === undefined) {
      await ctx.db.patch(tokenId, { revokedAt: Date.now() });
    }
    return { success: true };
  },
});

/**
 * Check a request's token and count it against the token's rate limit.
 * Unknown, revoked and orphaned tokens all read "invalid".
 */
export const authenticate = internalMutation({
  args: { tokenHash: v.string() },
  handler: async (ctx, { tokenHash }) => {
    const token = await ctx.db
      .query('mcp_tokens')
      .withIndex('by_token_hash', (q) => q.eq('tokenHash', tokenHash))
      .first();
    if (!token || token.revokedAt !== undefined) {
      return { ok: false as const, reason: 'invalid' as const };
    }
    if (!(await ctx.db.get(token.userId))) {
      return { ok: false as const, reason: 'invalid' as const };
    }

    const now = Date.now();
    const window = nextRateWindow(token, now);
    await ctx.db.patch(token._id, {
      windowStart: window.windowStart,
      windowCount: window.windowCount,
      ...(window.allowed ? { lastUsedAt: now } : {}),
    });
    if (!window.allowed) {
      return {
        ok: false as const,
        reason: 'rate_limited' as const,
        retryAfterSeconds: window.retryAfterSeconds,
      };
    }
    return { ok: true as const, userId: token.userId, scope: token.scope };
  },
});

export const findUserByUsername = internalQuery({
  args: { username: v.string() },
  handler: async (ctx, { username }) => {
    const user = await ctx.db
      .query('users')
      .withIndex('by_username', (q) => q.eq('username', username.toLowerCase()))
      .first();
    return user?._id ?? null;
  },
});

/**
 * Mint a token for a user from the command line, for setting up a client
 * without the app:
 *
 *   npx convex run --prod mcpTokens:issueToken \
 *     '{"username": "you", "name": "Claude Code", "scope": "write"}'
 */
export const issueToken = internalAction({
  args: { username: v.string(), name: v.string(), scope: vScope },
  handler: async (
    ctx,
    { username, name, scope },
  ): Promise<{ token: string }> => {
    const userId = await ctx.runQuery(internal.mcpTokens.findUserByUsername, {
      username,
    });
    if (!userId) throw new ConvexError(`No Crate user named ${username}`);
    const token = generateToken();
    await ctx.runMutation(internal.mcpTokens.storeToken, {
      userId,
      name,
      scope,
      tokenHash: await hashToken(token),
      prefix: token.slice(0, VISIBLE_PREFIX_LENGTH),
    });
    return { token };
  },
});
