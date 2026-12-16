import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import schema from '@/convex/schema';
import { MAX_ACTIVE_TOKENS, RATE_LIMIT } from '@/convex/lib/mcp/tokens';

const modules = import.meta.glob('../../convex/**/*.*s');
type TestContext = ReturnType<typeof convexTest>;

interface SeedTrack {
  title: string;
  artist: string;
  releaseId: number;
  styles?: string;
  genres?: string;
  duration?: string;
  checkedNoAudio?: boolean;
}

/** A user who owns `releases` (release ID → year) with `tracks` on them. */
async function seedCollector(
  t: TestContext,
  username: string,
  releases: Record<number, number>,
  tracks: SeedTrack[],
) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {
      email: `${username}@example.com`,
      username,
    });
    for (const [releaseId, year] of Object.entries(releases)) {
      await ctx.db.insert('user_releases', {
        user_id: userId,
        discogs_release_id: Number(releaseId),
      });
      await ctx.db.insert('discogs_releases', {
        discogs_release_id: Number(releaseId),
        basic_release_data: { basic_information: { title: 'LP', year } },
      });
    }
    const trackIds: Record<string, Id<'tracks'>> = {};
    for (const track of tracks) {
      trackIds[track.title] = await ctx.db.insert('tracks', {
        id: crypto.randomUUID(),
        discogs_release_id: track.releaseId,
        title: track.title,
        artist: track.artist,
        position: 'A1',
        duration: track.duration ?? '5:00',
        genres: track.genres ?? 'Electronic',
        styles: track.styles,
        ...(track.checkedNoAudio ? { youtube_checked_at: 1 } : {}),
      });
    }
    return { userId, trackIds };
  });
}

async function createToken(
  t: TestContext,
  userId: Id<'users'>,
  scope: 'read' | 'write' = 'write',
) {
  const { token } = await t
    .withIdentity({ subject: userId })
    .action(api.mcpTokens.createToken, { name: 'Claude Code', scope });
  return token;
}

// Hold audio matching scheduled by sharing so it doesn't run after a test.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

let nextId = 1;

async function rpc(
  t: TestContext,
  token: string | null,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await t.fetch('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  return {
    response,
    body: response.status === 202 ? null : await response.json(),
  };
}

async function callTool(
  t: TestContext,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const { response, body } = await rpc(t, token, 'tools/call', {
    name,
    arguments: args,
  });
  expect(response.status).toBe(200);
  return body.result as {
    isError?: boolean;
    content: { type: string; text: string }[];
    structuredContent?: any;
  };
}

const LIBRARY: SeedTrack[] = [
  {
    title: 'Sunburn',
    artist: 'Kaidi Tatham',
    releaseId: 1,
    styles: 'Broken Beat,Future Jazz',
    genres: 'Electronic,Jazz',
    duration: '6:10',
  },
  {
    title: 'Find A Way',
    artist: 'Dego',
    releaseId: 1,
    styles: 'Broken Beat',
    duration: '5:20',
  },
  { title: 'Rej', artist: 'Âme', releaseId: 2, styles: 'Deep House' },
  {
    title: 'Boogie Down',
    artist: 'Kaidi Tatham',
    releaseId: 3,
    styles: 'Boogie',
    genres: 'Funk / Soul',
  },
  {
    title: 'Lost Signal',
    artist: 'Unknown',
    releaseId: 3,
    styles: 'Boogie',
    checkedNoAudio: true,
  },
];
const YEARS = { 1: 2003, 2: 2006, 3: 1983 };

describe('MCP transport and auth', () => {
  it('rejects requests without a valid, live token', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, LIBRARY);

    const missing = await rpc(t, null, 'tools/list');
    expect(missing.response.status).toBe(401);
    expect(missing.response.headers.get('WWW-Authenticate')).toMatch(
      /^Bearer /,
    );

    const malformed = await rpc(t, 'not-a-token', 'tools/list');
    expect(malformed.response.status).toBe(401);

    const unknown = await rpc(t, `cr8_pat_${'a'.repeat(40)}`, 'tools/list');
    expect(unknown.response.status).toBe(401);

    const token = await createToken(t, userId);
    expect((await rpc(t, token, 'tools/list')).response.status).toBe(200);

    const [stored] = await t
      .withIdentity({ subject: userId })
      .query(api.mcpTokens.listTokens, {});
    await t
      .withIdentity({ subject: userId })
      .mutation(api.mcpTokens.revokeToken, { tokenId: stored._id });
    expect((await rpc(t, token, 'tools/list')).response.status).toBe(401);
  });

  it('never stores the token itself, only its hash', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, []);
    const token = await createToken(t, userId);
    const rows = await t.run((ctx) => ctx.db.query('mcp_tokens').collect());
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0].prefix).toBe(token.slice(0, rows[0].prefix.length));
  });

  it('initializes, negotiates the protocol version and lists tools and prompts', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, []);
    const token = await createToken(t, userId);

    const init = await rpc(t, token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.body.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'crate' },
      capabilities: { tools: {}, prompts: {} },
    });

    const notification = await t.fetch('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }),
    });
    expect(notification.status).toBe(202);

    const tools = await rpc(t, token, 'tools/list');
    expect(
      tools.body.result.tools.map((tool: { name: string }) => tool.name),
    ).toEqual([
      'list_library_stats',
      'search_tracks',
      'list_playlists',
      'get_playlist',
      'create_playlist',
      'update_playlist_tracks',
      'set_playlist_visibility',
      'get_playlist_embed',
    ]);

    const prompts = await rpc(t, token, 'prompts/list');
    expect(prompts.body.result.prompts[0].name).toBe('curate_set');
  });

  it('answers non-POST methods, bad versions, bad JSON and oversized bodies', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, []);
    const token = await createToken(t, userId);

    expect((await t.fetch('/mcp', { method: 'GET' })).status).toBe(405);
    expect((await t.fetch('/mcp', { method: 'DELETE' })).status).toBe(405);
    const preflight = await t.fetch('/mcp', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain(
      'Authorization',
    );

    const badVersion = await rpc(t, token, 'ping', undefined, {
      'MCP-Protocol-Version': '1999-01-01',
    });
    expect(badVersion.response.status).toBe(400);

    const badJson = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{not json',
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error.code).toBe(-32700);

    const huge = await t.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'ping',
        params: { pad: 'x'.repeat(70_000) },
      }),
    });
    expect(huge.status).toBe(413);

    const unknownMethod = await rpc(t, token, 'sampling/createMessage');
    expect(unknownMethod.body.error.code).toBe(-32601);
  });

  it('rate-limits each token', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, []);
    const token = await createToken(t, userId);
    // Put the token at the edge of its window rather than sending 120 requests.
    await t.run(async (ctx) => {
      const row = (await ctx.db.query('mcp_tokens').first())!;
      await ctx.db.patch(row._id, {
        windowStart: Date.now(),
        windowCount: RATE_LIMIT.requests - 1,
      });
    });
    expect((await rpc(t, token, 'ping')).response.status).toBe(200);
    const limited = await rpc(t, token, 'ping');
    expect(limited.response.status).toBe(429);
    expect(Number(limited.response.headers.get('Retry-After'))).toBeGreaterThan(
      0,
    );
  });

  it('keeps read-only tokens away from write tools', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    const token = await createToken(t, userId, 'read');

    const result = await callTool(t, token, 'create_playlist', {
      title: 'Nope',
      trackIds: [trackIds.Sunburn],
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/read-only/);
    expect(
      await t.run((ctx) => ctx.db.query('playlists').collect()),
    ).toHaveLength(0);

    const stats = await callTool(t, token, 'list_library_stats');
    expect(stats.isError).toBeUndefined();
  });
});

describe('MCP token management', () => {
  it('caps active tokens and only lets owners revoke', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, []);
    const { userId: otherId } = await seedCollector(t, 'other', {}, []);
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) await createToken(t, userId);
    await expect(createToken(t, userId)).rejects.toThrow(/revoke one first/);

    const [first] = await t
      .withIdentity({ subject: userId })
      .query(api.mcpTokens.listTokens, {});
    await expect(
      t
        .withIdentity({ subject: otherId })
        .mutation(api.mcpTokens.revokeToken, { tokenId: first._id }),
    ).rejects.toThrow(/Token not found/);
    await expect(
      t.action(api.mcpTokens.createToken, { name: 'x', scope: 'read' }),
    ).rejects.toThrow(/Not authenticated/);
  });

  it('issues a token from the command line by username', async () => {
    const t = convexTest(schema, modules);
    await seedCollector(t, 'ahmed', YEARS, LIBRARY);
    const { token } = await t.action(internal.mcpTokens.issueToken, {
      username: 'Ahmed',
      name: 'CLI',
      scope: 'read',
    });
    const stats = await callTool(t, token, 'list_library_stats');
    expect(stats.structuredContent.trackCount).toBe(LIBRARY.length);
  });
});

describe('MCP library tools', () => {
  it('summarises the library', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    await t
      .withIdentity({ subject: userId })
      .mutation(api.favorites.addFavorite, {
        trackId: trackIds.Sunburn,
      });
    const token = await createToken(t, userId, 'read');

    const { structuredContent: stats } = await callTool(
      t,
      token,
      'list_library_stats',
    );
    expect(stats).toMatchObject({
      trackCount: 5,
      releaseCount: 3,
      artistCount: 4,
      favoriteCount: 1,
      playlistCount: 0,
      audio: { pending: 4, unavailable: 1 },
      decades: [
        { decade: '1980s', count: 2 },
        { decade: '2000s', count: 3 },
      ],
    });
    expect(stats.styles.slice(0, 2)).toEqual([
      { name: 'Boogie', count: 2 },
      { name: 'Broken Beat', count: 2 },
    ]);
    expect(stats.topArtists[0]).toEqual({ name: 'Kaidi Tatham', count: 2 });
  });

  it('searches with filters, accents and pagination', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    await t
      .withIdentity({ subject: userId })
      .mutation(api.favorites.addFavorite, {
        trackId: trackIds['Boogie Down'],
      });
    const token = await createToken(t, userId, 'read');
    const titles = async (args: Record<string, unknown>) =>
      (
        await callTool(t, token, 'search_tracks', args)
      ).structuredContent.tracks.map((track: { title: string }) => track.title);

    expect(await titles({ style: 'broken beat' })).toEqual([
      'Sunburn',
      'Find A Way',
    ]);
    expect(await titles({ query: 'ame' })).toEqual(['Rej']);
    expect(await titles({ artist: 'kaidi', genre: 'Funk / Soul' })).toEqual([
      'Boogie Down',
    ]);
    expect(await titles({ decade: 1980 })).toEqual([
      'Boogie Down',
      'Lost Signal',
    ]);
    expect(await titles({ style: 'Boogie', playableOnly: true })).toEqual([
      'Boogie Down',
    ]);
    expect(await titles({ favoritesOnly: true })).toEqual(['Boogie Down']);
    expect(await titles({ sort: 'year', limit: 1 })).toEqual(['Boogie Down']);

    const page = await callTool(t, token, 'search_tracks', {
      limit: 2,
      offset: 2,
    });
    expect(page.structuredContent).toMatchObject({
      libraryTrackCount: 5,
      matched: 5,
      offset: 2,
      nextOffset: 4,
    });
    expect(page.structuredContent.tracks[0]).toMatchObject({
      id: trackIds.Rej,
      artist: 'Âme',
      styles: ['Deep House'],
      year: 2006,
      favorite: false,
      audioStatus: 'pending',
    });
  });

  it('reports invalid input to the model instead of failing the request', async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedCollector(t, 'ahmed', YEARS, LIBRARY);
    const token = await createToken(t, userId);

    for (const [name, args, message] of [
      ['search_tracks', { limit: 500 }, /limit must be between 1 and 50/],
      ['search_tracks', { mood: 'happy' }, /unknown field\(s\): mood/],
      ['create_playlist', { title: '   ' }, /title must not be empty/],
      ['create_playlist', { title: 'x', trackIds: ['a', 'a'] }, /duplicates/],
      ['get_playlist', {}, /playlistId must be a string/],
      [
        'set_playlist_visibility',
        { playlistId: 'x', visibility: 'secret' },
        /must be one of/,
      ],
    ] as const) {
      const result = await callTool(t, token, name, args);
      expect(result.isError, name).toBe(true);
      expect(result.content[0].text).toMatch(message);
    }

    const unknownTool = await rpc(t, token, 'tools/call', {
      name: 'drop_tables',
      arguments: {},
    });
    expect(unknownTool.body.error.code).toBe(-32602);
  });
});

describe('MCP playlist curation', () => {
  it('creates, edits, reorders, shares and embeds a playlist', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds: ids } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    const token = await createToken(t, userId);

    const created = await callTool(t, token, 'create_playlist', {
      title: '  Paprika Broken Beat  ',
      description: 'For paprikaf.com',
      trackIds: [ids.Sunburn, ids['Find A Way']],
    });
    expect(created.isError).toBeUndefined();
    const playlist = created.structuredContent;
    expect(playlist).toMatchObject({
      title: 'Paprika Broken Beat',
      visibility: 'private',
      embedUrl: null,
      trackCount: 2,
      totalDuration: '11:30',
    });

    const edited = await callTool(t, token, 'update_playlist_tracks', {
      playlistId: playlist.id,
      remove: [ids['Find A Way']],
      add: [ids.Rej, ids['Boogie Down'], ids.Sunburn],
      insertAt: 0,
    });
    expect(edited.structuredContent.changes).toMatchObject({
      removed: 1,
      added: 2,
      skippedAlreadyInPlaylist: [ids.Sunburn],
    });
    expect(
      edited.structuredContent.playlist.tracks.map(
        (track: { title: string }) => track.title,
      ),
    ).toEqual(['Rej', 'Boogie Down', 'Sunburn']);

    const reordered = await callTool(t, token, 'update_playlist_tracks', {
      playlistId: playlist.id,
      order: [ids.Sunburn, ids.Rej, ids['Boogie Down']],
    });
    expect(
      reordered.structuredContent.playlist.tracks.map(
        (track: { position: number; title: string }) =>
          `${track.position}. ${track.title}`,
      ),
    ).toEqual(['1. Sunburn', '2. Rej', '3. Boogie Down']);

    // The app sees the same order.
    const inApp = await t
      .withIdentity({ subject: userId })
      .query(api.playlists.getPlaylist, { playlistId: playlist.id });
    expect(inApp?.tracks.map((track) => track.title)).toEqual([
      'Sunburn',
      'Rej',
      'Boogie Down',
    ]);

    const privateEmbed = await callTool(t, token, 'get_playlist_embed', {
      playlistId: playlist.id,
    });
    expect(privateEmbed.structuredContent).toMatchObject({
      shared: false,
      embedUrl: null,
    });

    const shared = await callTool(t, token, 'set_playlist_visibility', {
      playlistId: playlist.id,
      visibility: 'unlisted',
    });
    const shareId = (await t.run((ctx) =>
      ctx.db.get(playlist.id as Id<'playlists'>),
    ))!.share_id;
    expect(shared.structuredContent).toMatchObject({
      shared: true,
      visibility: 'unlisted',
      embedUrl: `https://cr8.audio/embed/${shareId}`,
      shareUrl: `https://cr8.audio/p/${shareId}`,
    });

    const embed = await callTool(t, token, 'get_playlist_embed', {
      playlistId: playlist.id,
    });
    expect(embed.structuredContent.iframe).toContain(
      `src="https://cr8.audio/embed/${shareId}"`,
    );
    expect(embed.structuredContent.iframe).toContain(
      'title="Paprika Broken Beat on Crate"',
    );

    // The public page serves it.
    const publicView = await t.query(api.playlists.getPublicPlaylist, {
      publicId: shareId!,
    });
    expect(publicView?.tracks).toHaveLength(3);

    const listed = await callTool(t, token, 'list_playlists');
    expect(listed.structuredContent.playlists).toEqual([
      expect.objectContaining({
        id: playlist.id,
        trackCount: 3,
        visibility: 'unlisted',
      }),
    ]);
  });

  it('creates a shared playlist in one call', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds: ids } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    const token = await createToken(t, userId);
    const created = await callTool(t, token, 'create_playlist', {
      title: 'Public set',
      trackIds: [ids.Rej],
      visibility: 'public',
    });
    expect(created.structuredContent.visibility).toBe('public');
    expect(created.structuredContent.embedUrl).toMatch(
      /^https:\/\/cr8\.audio\/embed\/\w{12}$/,
    );
  });

  it('rejects bad edits without changing the playlist', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds: ids } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    const token = await createToken(t, userId);
    const { structuredContent: playlist } = await callTool(
      t,
      token,
      'create_playlist',
      {
        title: 'Set',
        trackIds: [ids.Sunburn, ids.Rej],
      },
    );

    const nothing = await callTool(t, token, 'update_playlist_tracks', {
      playlistId: playlist.id,
    });
    expect(nothing.content[0].text).toMatch(/Nothing to change/);

    const incomplete = await callTool(t, token, 'update_playlist_tracks', {
      playlistId: playlist.id,
      add: [ids['Boogie Down']],
      order: [ids.Rej, ids.Sunburn],
    });
    expect(incomplete.isError).toBe(true);
    expect(incomplete.content[0].text).toContain(
      `Missing: ${ids['Boogie Down']}`,
    );

    const after = await callTool(t, token, 'get_playlist', {
      playlistId: playlist.id,
    });
    expect(
      after.structuredContent.tracks.map(
        (track: { title: string }) => track.title,
      ),
    ).toEqual(['Sunburn', 'Rej']);
  });

  it('keeps favorites private', async () => {
    const t = convexTest(schema, modules);
    const { userId, trackIds: ids } = await seedCollector(
      t,
      'ahmed',
      YEARS,
      LIBRARY,
    );
    await t
      .withIdentity({ subject: userId })
      .mutation(api.favorites.addFavorite, {
        trackId: ids.Sunburn,
      });
    const token = await createToken(t, userId);
    const { structuredContent } = await callTool(t, token, 'list_playlists');
    const favorites = structuredContent.playlists.find(
      (p: { isFavorites: boolean }) => p.isFavorites,
    );
    const result = await callTool(t, token, 'set_playlist_visibility', {
      playlistId: favorites.id,
      visibility: 'public',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/Favorites stay private/);
  });
});

describe('MCP ownership boundaries', () => {
  it("can't read or change another user's playlists", async () => {
    const t = convexTest(schema, modules);
    const alice = await seedCollector(t, 'alice', YEARS, LIBRARY);
    const bob = await seedCollector(t, 'bob', {}, []);
    const aliceToken = await createToken(t, alice.userId);
    const bobToken = await createToken(t, bob.userId);
    const { structuredContent: playlist } = await callTool(
      t,
      aliceToken,
      'create_playlist',
      {
        title: "Alice's secret set",
        trackIds: [alice.trackIds.Sunburn],
      },
    );

    for (const [name, args] of [
      ['get_playlist', { playlistId: playlist.id }],
      ['get_playlist_embed', { playlistId: playlist.id }],
      [
        'set_playlist_visibility',
        { playlistId: playlist.id, visibility: 'public' },
      ],
      [
        'update_playlist_tracks',
        { playlistId: playlist.id, remove: [alice.trackIds.Sunburn] },
      ],
      ['search_tracks', { excludePlaylistId: playlist.id }],
    ] as const) {
      const result = await callTool(t, bobToken, name, args);
      expect(result.isError, name).toBe(true);
      expect(result.content[0].text).toMatch(/Playlist not found/);
    }

    const bobsLists = await callTool(t, bobToken, 'list_playlists');
    expect(bobsLists.structuredContent.playlists).toEqual([]);
    const bobsLibrary = await callTool(t, bobToken, 'search_tracks');
    expect(bobsLibrary.structuredContent.matched).toBe(0);

    const after = await callTool(t, aliceToken, 'get_playlist', {
      playlistId: playlist.id,
    });
    expect(after.structuredContent).toMatchObject({
      visibility: 'private',
      trackCount: 1,
    });
  });

  it("can't add tracks from outside your library", async () => {
    const t = convexTest(schema, modules);
    const alice = await seedCollector(t, 'alice', YEARS, LIBRARY);
    const bob = await seedCollector(t, 'bob', { 9: 1999 }, [
      { title: 'Bob Only', artist: 'Bob', releaseId: 9 },
    ]);
    const aliceToken = await createToken(t, alice.userId);

    const created = await callTool(t, aliceToken, 'create_playlist', {
      title: 'Sneaky',
      trackIds: [alice.trackIds.Sunburn, bob.trackIds['Bob Only']],
    });
    expect(created.isError).toBe(true);
    expect(created.content[0].text).toContain(
      `Not tracks in your library: ${bob.trackIds['Bob Only']}`,
    );
    expect(
      await t.run((ctx) => ctx.db.query('playlists').collect()),
    ).toHaveLength(0);

    const garbage = await callTool(t, aliceToken, 'create_playlist', {
      title: 'Garbage',
      trackIds: ['not-a-real-id'],
    });
    expect(garbage.content[0].text).toMatch(
      /Not tracks in your library: not-a-real-id/,
    );
  });
});
