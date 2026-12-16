import { createFileRoute } from '@tanstack/react-router';
import { env } from 'cloudflare:workers';

/**
 * https://cr8.audio/api/mcp: the Crate MCP server's public address. The
 * server itself is a Convex HTTP action (convex/mcpHttp.ts); this forwards
 * requests to it unchanged, so clients have a stable URL on our domain.
 */

const MAX_BODY_BYTES = 64 * 1024;

const FORWARDED_REQUEST_HEADERS = [
  'authorization',
  'content-type',
  'accept',
  'mcp-protocol-version',
  'mcp-session-id',
  'last-event-id',
  'origin',
  'access-control-request-method',
  'access-control-request-headers',
];

/** The Convex deployment's HTTP actions origin (`*.convex.site`). */
export function convexSiteUrl(
  siteUrl: string | undefined = env.CONVEX_SITE_URL,
  cloudUrl: string | undefined = import.meta.env.VITE_CONVEX_URL,
): string | null {
  if (siteUrl) return siteUrl.replace(/\/+$/, '');
  if (!cloudUrl) return null;
  return cloudUrl
    .replace(/\/+$/, '')
    .replace(/\.convex\.cloud$/, '.convex.site');
}

async function forward(request: Request): Promise<Response> {
  const upstream = convexSiteUrl();
  if (!upstream) {
    return Response.json(
      { error: 'The MCP server is not configured on this deployment' },
      { status: 503 },
    );
  }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Request too large' },
      },
      { status: 413 },
    );
  }

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const hasBody = request.method === 'POST';
  const response = await fetch(`${upstream}/mcp`, {
    method: request.method,
    headers,
    body: hasBody ? await request.text() : undefined,
  });

  // Copy into a fresh, mutable response for the app's header middleware.
  return new Response(response.body, {
    status: response.status,
    headers: response.headers,
  });
}

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      POST: ({ request }) => forward(request),
      GET: ({ request }) => forward(request),
      DELETE: ({ request }) => forward(request),
      OPTIONS: ({ request }) => forward(request),
    },
  },
});
