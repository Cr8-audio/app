import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Route, convexSiteUrl } from '@/app/api/mcp';

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = (Route.options.server as { handlers: Record<string, Handler> })
  .handlers;
const bindings = env as Record<string, unknown>;

afterEach(() => {
  vi.unstubAllGlobals();
  delete bindings.CONVEX_SITE_URL;
});

describe('/api/mcp proxy', () => {
  it('derives the Convex site URL from the cloud URL', () => {
    expect(
      convexSiteUrl(undefined, 'https://happy-otter-123.convex.cloud'),
    ).toBe('https://happy-otter-123.convex.site');
    expect(convexSiteUrl('https://api.example.com/', 'x')).toBe(
      'https://api.example.com',
    );
    expect(convexSiteUrl(undefined, undefined)).toBeNull();
  });

  it('forwards the request with only the MCP headers and passes the answer back', async () => {
    bindings.CONVEX_SITE_URL = 'https://crate.convex.site';
    const upstream = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ jsonrpc: '2.0', id: 1, result: {} }, { status: 200 }),
    );
    vi.stubGlobal('fetch', upstream);

    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const response = await handlers.POST({
      request: new Request('https://cr8.audio/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer cr8_pat_x',
          'Content-Type': 'application/json',
          'MCP-Protocol-Version': '2025-06-18',
          Cookie: 'session=secret',
        },
        body,
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: {},
    });
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe('https://crate.convex.site/mcp');
    const headers = init.headers as Headers;
    expect(headers.get('authorization')).toBe('Bearer cr8_pat_x');
    expect(headers.get('mcp-protocol-version')).toBe('2025-06-18');
    expect(headers.get('cookie')).toBeNull();
    expect(init.body).toBe(body);
  });

  it('refuses oversized bodies at the edge', async () => {
    bindings.CONVEX_SITE_URL = 'https://crate.convex.site';
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const response = await handlers.POST({
      request: new Request('https://cr8.audio/api/mcp', {
        method: 'POST',
        headers: { 'Content-Length': String(100 * 1024) },
        body: 'x',
      }),
    });
    expect(response.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });
});
