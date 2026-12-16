/**
 * The Crate MCP server: a stateless Streamable HTTP endpoint at /mcp on the
 * Convex site (cr8.audio/api/mcp proxies to it). Every request needs a
 * personal access token (`Authorization: Bearer cr8_pat_…`) and acts as the
 * token's owner.
 */
import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { httpAction, type ActionCtx } from './_generated/server';
import {
  JSON_RPC,
  SUPPORTED_PROTOCOL_VERSIONS,
  ToolError,
  handleMcpMessage,
} from './lib/mcp/protocol';
import { bearerToken, hashToken, looksLikeToken } from './lib/mcp/tokens';
import type { ToolName } from './lib/mcp/tools';

export const MAX_BODY_BYTES = 64 * 1024;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Retry-After',
  'Access-Control-Max-Age': '86400',
};

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...headers,
    },
  });
}

function rpcError(status: number, code: number, message: string, headers = {}) {
  return json(
    { jsonrpc: '2.0', id: null, error: { code, message } },
    status,
    headers,
  );
}

function unauthorized(message: string) {
  return rpcError(401, JSON_RPC.INVALID_REQUEST, message, {
    'WWW-Authenticate': `Bearer realm="crate", error="invalid_token", error_description="${message}"`,
  });
}

type ToolRunner = (
  ctx: ActionCtx,
  userId: Id<'users'>,
  input: unknown,
) => Promise<unknown>;

const TOOL_RUNNERS: Record<ToolName, ToolRunner> = {
  list_library_stats: (ctx, userId, input) =>
    ctx.runQuery(internal.mcpData.runLibraryStats, { userId, input }),
  search_tracks: (ctx, userId, input) =>
    ctx.runQuery(internal.mcpData.runSearchTracks, { userId, input }),
  list_playlists: (ctx, userId, input) =>
    ctx.runQuery(internal.mcpData.runListPlaylists, { userId, input }),
  get_playlist: (ctx, userId, input) =>
    ctx.runQuery(internal.mcpData.runGetPlaylist, { userId, input }),
  get_playlist_embed: (ctx, userId, input) =>
    ctx.runQuery(internal.mcpData.runGetPlaylistEmbed, { userId, input }),
  create_playlist: (ctx, userId, input) =>
    ctx.runMutation(internal.mcpData.runCreatePlaylist, { userId, input }),
  update_playlist_tracks: (ctx, userId, input) =>
    ctx.runMutation(internal.mcpData.runUpdatePlaylistTracks, {
      userId,
      input,
    }),
  set_playlist_visibility: (ctx, userId, input) =>
    ctx.runMutation(internal.mcpData.runSetPlaylistVisibility, {
      userId,
      input,
    }),
};

export const mcpPreflight = httpAction(
  async () => new Response(null, { status: 204, headers: CORS_HEADERS }),
);

/** No server-to-client stream and no sessions: only POST is served. */
export const mcpMethodNotAllowed = httpAction(async () =>
  json(
    {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: JSON_RPC.INVALID_REQUEST,
        message: 'Method not allowed: this MCP server is stateless, POST only',
      },
    },
    405,
    { Allow: 'POST, OPTIONS' },
  ),
);

export const mcpPost = httpAction(async (ctx, request) => {
  const protocolVersion = request.headers.get('mcp-protocol-version');
  if (
    protocolVersion &&
    !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(
      protocolVersion,
    )
  ) {
    return rpcError(
      400,
      JSON_RPC.INVALID_REQUEST,
      `Unsupported MCP-Protocol-Version: ${protocolVersion}`,
    );
  }

  const token = bearerToken(request.headers.get('authorization'));
  if (!token) {
    return unauthorized('Missing bearer token. Create one in Crate settings.');
  }
  if (!looksLikeToken(token)) return unauthorized('Invalid token');

  const auth = await ctx.runMutation(internal.mcpTokens.authenticate, {
    tokenHash: await hashToken(token),
  });
  if (!auth.ok) {
    if (auth.reason === 'rate_limited') {
      return rpcError(429, JSON_RPC.INVALID_REQUEST, 'Too many requests', {
        'Retry-After': String(auth.retryAfterSeconds),
      });
    }
    return unauthorized('Invalid or revoked token');
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return rpcError(413, JSON_RPC.INVALID_REQUEST, 'Request too large');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return rpcError(413, JSON_RPC.INVALID_REQUEST, 'Request too large');
  }

  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return rpcError(400, JSON_RPC.PARSE_ERROR, 'Parse error');
  }

  const response = await handleMcpMessage(message, {
    scope: auth.scope,
    callTool: async (name, input) => {
      try {
        return await TOOL_RUNNERS[name](ctx, auth.userId, input);
      } catch (error) {
        if (error instanceof ConvexError) {
          throw new ToolError(String(error.data));
        }
        throw error;
      }
    },
  });

  if (!response)
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  return json(response);
});
