import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import schema from '@/convex/schema';

const modules = import.meta.glob('../../convex/**/*.*s');
type TestContext = ReturnType<typeof convexTest>;

const TRACKS = [
  { title: 'Sunburn', styles: 'Broken Beat,Future Jazz' },
  { title: 'Find A Way', styles: 'Broken Beat' },
  { title: 'Boogie Down', styles: 'Boogie' },
  { title: 'Untagged' },
];

async function seed(t: TestContext, username = 'ahmed') {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {
      email: `${username}@example.com`,
      username,
    });
    await ctx.db.insert('user_releases', {
      user_id: userId,
      discogs_release_id: `release-${username}`,
    });
    const ids: Record<string, Id<'tracks'>> = {};
    for (const track of TRACKS) {
      ids[track.title] = await ctx.db.insert('tracks', {
        id: `${username}-${track.title}`,
        discogs_release_id: `release-${username}`,
        title: track.title,
        artist: 'Kaidi Tatham',
        position: 'A1',
        duration: '5:00',
        styles: track.styles,
      });
    }
    return { userId, ids };
  });
}

// Hold audio matching scheduled for shared playlists.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('curating the library', () => {
  it('pages one style or the favorites only', async () => {
    const t = convexTest(schema, modules);
    const { userId, ids } = await seed(t);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.favorites.addFavorite, {
      trackId: ids['Boogie Down'],
    });

    const titles = async (args: { style?: string; favoritesOnly?: boolean }) =>
      (
        await as.query(api.tracks.listLibrary, {
          ...args,
          pageIndex: 0,
          pageSize: 25,
        })
      ).tracks.map((track) => track.title);

    expect(await titles({ style: 'broken beat' })).toEqual([
      'Sunburn',
      'Find A Way',
    ]);
    expect(await titles({ favoritesOnly: true })).toEqual(['Boogie Down']);
    expect(await titles({ style: 'Broken Beat', favoritesOnly: true })).toEqual(
      [],
    );

    const queue = await as.query(api.tracks.listLibraryQueue, {
      style: 'Boogie',
    });
    expect(queue.map((track) => track.title)).toEqual(['Boogie Down']);
  });

  it('counts styles and favorites for the filter chips', async () => {
    const t = convexTest(schema, modules);
    const { userId, ids } = await seed(t);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.favorites.addFavorite, { trackId: ids.Sunburn });

    expect(await as.query(api.tracks.getLibraryFacets, {})).toEqual({
      styles: [
        { name: 'Broken Beat', count: 2 },
        { name: 'Boogie', count: 1 },
        { name: 'Future Jazz', count: 1 },
      ],
      favoriteCount: 1,
    });
    expect(await t.query(api.tracks.getLibraryFacets, {})).toEqual({
      styles: [],
      favoriteCount: 0,
    });
  });

  it('adds picked tracks to a playlist in order, skipping ones already there', async () => {
    const t = convexTest(schema, modules);
    const { userId, ids } = await seed(t);
    const as = t.withIdentity({ subject: userId });
    const { playlistId } = await as.mutation(
      api.playlists.createPlaylistWithTracks,
      {
        title: 'Set',
        trackIds: [ids['Find A Way']],
      },
    );

    const result = await as.mutation(api.playlists.addTracksToPlaylist, {
      playlistId,
      trackIds: [
        ids['Boogie Down'],
        ids['Find A Way'],
        ids.Sunburn,
        ids['Boogie Down'],
      ],
    });
    expect(result).toEqual({ added: 2, skipped: 2 });

    const playlist = await as.query(api.playlists.getPlaylist, { playlistId });
    expect(playlist?.tracks.map((track) => track.title)).toEqual([
      'Find A Way',
      'Boogie Down',
      'Sunburn',
    ]);
  });

  it("won't add to someone else's playlist", async () => {
    const t = convexTest(schema, modules);
    const owner = await seed(t, 'owner');
    const other = await seed(t, 'other');
    const { playlistId } = await t
      .withIdentity({ subject: owner.userId })
      .mutation(api.playlists.createPlaylistWithTracks, {
        title: 'Mine',
        trackIds: [],
      });

    await expect(
      t
        .withIdentity({ subject: other.userId })
        .mutation(api.playlists.addTracksToPlaylist, {
          playlistId,
          trackIds: [other.ids.Sunburn],
        }),
    ).rejects.toThrow(/Not authorized/);
  });
});
