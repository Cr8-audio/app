import { describe, expect, it, vi } from 'vitest';
import {
  durationSeconds,
  fold,
  formatSeconds,
  matchesTrackFilters,
  planPlaylistEdit,
  releaseYear,
} from '@/convex/lib/mcp/library';
import { findPrompt } from '@/convex/lib/mcp/prompts';
import {
  LATEST_PROTOCOL_VERSION,
  ToolError,
  handleMcpMessage,
  type McpContext,
} from '@/convex/lib/mcp/protocol';
import { listTools, toolInputs } from '@/convex/lib/mcp/tools';
import {
  bearerToken,
  generateToken,
  hashToken,
  looksLikeToken,
  nextRateWindow,
} from '@/convex/lib/mcp/tokens';
import { parseArguments } from '@/convex/lib/mcp/schema';

function context(overrides: Partial<McpContext> = {}): McpContext {
  return {
    scope: 'write',
    callTool: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
}

const request = (
  method: string,
  params?: unknown,
  id: number | string = 1,
) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});

describe('MCP JSON-RPC handling', () => {
  it('falls back to the latest protocol version it supports', async () => {
    const response = await handleMcpMessage(
      request('initialize', { protocolVersion: '2099-01-01' }),
      context(),
    );
    expect(response).toMatchObject({
      result: { protocolVersion: LATEST_PROTOCOL_VERSION },
    });
  });

  it('ignores notifications and client responses, and rejects batches', async () => {
    expect(
      await handleMcpMessage(
        { jsonrpc: '2.0', method: 'notifications/cancelled' },
        context(),
      ),
    ).toBeNull();
    expect(
      await handleMcpMessage({ jsonrpc: '2.0', id: 3, result: {} }, context()),
    ).toBeNull();
    expect(await handleMcpMessage([request('ping')], context())).toMatchObject({
      error: { code: -32600 },
    });
    expect(
      await handleMcpMessage({ id: 1, method: 'ping' }, context()),
    ).toMatchObject({
      error: { code: -32600 },
    });
  });

  it('passes parsed arguments to the tool and returns text and structured content', async () => {
    const callTool = vi.fn(async () => ({ matched: 2 }));
    const response = await handleMcpMessage(
      request('tools/call', {
        name: 'search_tracks',
        arguments: { style: '  Broken Beat ', limit: 5 },
      }),
      context({ callTool }),
    );
    expect(callTool).toHaveBeenCalledWith(
      'search_tracks',
      expect.objectContaining({
        style: 'Broken Beat',
        limit: 5,
        query: undefined,
      }),
    );
    expect(response).toMatchObject({
      id: 1,
      result: {
        structuredContent: { matched: 2 },
        content: [
          { type: 'text', text: expect.stringContaining('"matched": 2') },
        ],
      },
    });
  });

  it('turns tool errors into results the model can read, but hides internal errors', async () => {
    const toolError = await handleMcpMessage(
      request('tools/call', {
        name: 'get_playlist',
        arguments: { playlistId: 'x' },
      }),
      context({
        callTool: async () => {
          throw new ToolError('Playlist not found: x');
        },
      }),
    );
    expect(toolError).toMatchObject({
      result: { isError: true, content: [{ text: 'Playlist not found: x' }] },
    });

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const crash = await handleMcpMessage(
      request('tools/call', {
        name: 'get_playlist',
        arguments: { playlistId: 'x' },
      }),
      context({
        callTool: async () => {
          throw new Error('secret stack detail');
        },
      }),
    );
    spy.mockRestore();
    expect(crash).toMatchObject({
      error: { code: -32603, message: 'Internal error' },
    });
    expect(JSON.stringify(crash)).not.toContain('secret');
  });

  it('blocks write tools for read-only tokens before running them', async () => {
    const callTool = vi.fn();
    const response = await handleMcpMessage(
      request('tools/call', {
        name: 'update_playlist_tracks',
        arguments: { playlistId: 'x', remove: ['a'] },
      }),
      context({ scope: 'read', callTool }),
    );
    expect(callTool).not.toHaveBeenCalled();
    expect(response).toMatchObject({ result: { isError: true } });
  });

  it('renders the curate_set prompt with bounded arguments', async () => {
    const response = await handleMcpMessage(
      request('prompts/get', {
        name: 'curate_set',
        arguments: {
          vibe: 'broken beat into boogie',
          seed_artists: 'Dego',
          length: '40',
        },
      }),
      context(),
    );
    const text = (response as any).result.messages[0].content.text as string;
    expect(text).toContain('Curate a 12-track set');
    expect(text).toContain('Vibe: broken beat into boogie.');
    expect(text).toContain('Build around: Dego.');
    expect(text).toContain('get_playlist_embed');
    expect(findPrompt('curate_set')!.render({})).toContain(
      'Curate a 10-track set',
    );

    expect(
      await handleMcpMessage(
        request('prompts/get', { name: 'nope' }),
        context(),
      ),
    ).toMatchObject({ error: { code: -32602 } });
  });
});

describe('MCP tool definitions', () => {
  it('describe every tool with a closed input schema and safety annotations', () => {
    for (const tool of listTools()) {
      expect(tool.inputSchema).toMatchObject({
        type: 'object',
        additionalProperties: false,
      });
      expect(tool.annotations.openWorldHint).toBe(false);
      expect(typeof tool.annotations.readOnlyHint).toBe('boolean');
    }
    const writes = listTools().filter((tool) => !tool.annotations.readOnlyHint);
    expect(writes.map((tool) => tool.name)).toEqual([
      'create_playlist',
      'update_playlist_tracks',
      'set_playlist_visibility',
    ]);
    expect(
      writes.find((tool) => tool.name === 'update_playlist_tracks')?.annotations
        .destructiveHint,
    ).toBe(true);
  });

  it('validates arguments with readable messages', () => {
    const parse = (name: keyof typeof toolInputs, value: unknown) =>
      parseArguments(toolInputs[name] as never, value);
    expect(parse('list_library_stats', undefined)).toEqual({ top: undefined });
    expect(() => parse('list_library_stats', 'x')).toThrow(
      'arguments must be an object',
    );
    expect(() => parse('search_tracks', { decade: 1985.5 })).toThrow(
      'decade must be an integer',
    );
    expect(() => parse('create_playlist', { title: 'x'.repeat(121) })).toThrow(
      'title must be at most 120 characters',
    );
    expect(() =>
      parse('create_playlist', {
        title: 'x',
        trackIds: Array.from({ length: 101 }, (_, i) => `t${i}`),
      }),
    ).toThrow('trackIds must have at most 100 items');
    expect(() =>
      parse('update_playlist_tracks', { playlistId: 'p', add: [7] }),
    ).toThrow('add[0] must be a string');
  });
});

describe('MCP library helpers', () => {
  it('matches without accents or case, and genres and styles exactly', () => {
    const track = {
      title: 'Rej',
      artist: 'Âme',
      styles: 'Deep House,Tech House',
      genres: 'Electronic',
    };
    expect(fold(' ÂME ')).toBe('ame');
    expect(matchesTrackFilters(track, { artist: 'ame' })).toBe(true);
    expect(matchesTrackFilters(track, { style: 'house' })).toBe(false);
    expect(
      matchesTrackFilters(track, { style: 'deep house', query: 'tech' }),
    ).toBe(true);
  });

  it('reads durations and release years', () => {
    expect(durationSeconds('5:32')).toBe(332);
    expect(durationSeconds('1:02:03')).toBe(3723);
    expect(durationSeconds('')).toBeNull();
    expect(durationSeconds('5m')).toBeNull();
    expect(formatSeconds(3723)).toBe('1:02:03');
    expect(formatSeconds(332)).toBe('5:32');
    expect(releaseYear({ basic_information: { year: 1983 } })).toBe(1983);
    expect(releaseYear({ year: 0 })).toBeNull();
  });

  it('plans playlist edits: remove, add at a position, then reorder', () => {
    expect(
      planPlaylistEdit(
        ['a', 'b', 'c'],
        { remove: ['b', 'z'], add: ['d', 'a'], insertAt: 1 },
        10,
      ),
    ).toEqual({
      ok: true,
      tracks: ['a', 'd', 'c'],
      removed: ['b'],
      added: ['d'],
      notInPlaylist: ['z'],
      alreadyInPlaylist: ['a'],
    });
    expect(
      planPlaylistEdit(['a', 'b'], { order: ['b', 'a'] }, 10),
    ).toMatchObject({
      ok: true,
      tracks: ['b', 'a'],
    });
    expect(planPlaylistEdit(['a', 'b'], { order: ['b', 'x'] }, 10)).toEqual({
      ok: false,
      error: expect.stringMatching(/Missing: a\. Not in the playlist: x\./),
    });
    expect(planPlaylistEdit(['a'], { add: ['b', 'c'] }, 2)).toMatchObject({
      ok: false,
    });
  });
});

describe('MCP tokens', () => {
  it('generates well-formed, distinct tokens and hashes them', async () => {
    const token = generateToken();
    expect(looksLikeToken(token)).toBe(true);
    expect(generateToken()).not.toBe(token);
    expect(looksLikeToken(`${token}x`)).toBe(false);
    expect(await hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads bearer tokens', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer   abc ')).toBe('abc');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it('counts requests in fixed windows', () => {
    const limit = { requests: 2, windowMs: 1000 };
    let state = {};
    const results = [0, 100, 200].map((now) => {
      const next = nextRateWindow(state, now, limit);
      state = next;
      return next.allowed;
    });
    expect(results).toEqual([true, true, false]);
    expect(nextRateWindow(state, 1500, limit)).toMatchObject({
      allowed: true,
      windowCount: 1,
    });
  });
});
