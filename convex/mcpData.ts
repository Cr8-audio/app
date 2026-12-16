/**
 * What the MCP tools do. Each function is internal (only the MCP HTTP action
 * in mcpHttp.ts calls it), runs as the user the request's token belongs to,
 * and only reads or changes that user's library and playlists. Inputs arrive
 * already validated against convex/lib/mcp/tools.ts.
 *
 * Errors meant for the model are ConvexErrors with a message; missing and
 * other people's playlists both read "Playlist not found".
 */
import { ConvexError, v } from 'convex/values';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { resolveCollectionOwnerKey } from './discogsCollection';
import { favoritesPlaylistsOf } from './favorites';
import {
  decadeOf,
  durationSeconds,
  fold,
  formatSeconds,
  matchesTrackFilters,
  planPlaylistEdit,
  releaseYear,
  splitList,
  topCounts,
} from './lib/mcp/library';
import { MAX_PLAYLIST_TRACKS, type ToolInput } from './lib/mcp/tools';
import {
  isLegacyFlagSet,
  isShared,
  playlistVisibility,
  trackAudioStatus,
} from './lib/playlistSharing';
import { embedCode, embedUrl, shareUrl } from './lib/shareLinks';
import {
  applyPlaylistVisibility,
  applyTrackOrder,
  getPlaylistTracks,
  getPlaylistsForUser,
  insertPlaylistWithTracks,
  isPlaylistOwner,
  publicIdOf,
  scheduleAudioMatching,
} from './playlists';
import { libraryTracksOf } from './tracks';

type ReadCtx = Pick<QueryCtx, 'db'>;
type ReleaseId = Doc<'tracks'>['discogs_release_id'];

const DEFAULT_SEARCH_LIMIT = 20;
const DEFAULT_TOP = 25;

/** Where links point. Set CRATE_SITE_URL on a dev or preview deployment. */
export function siteOrigin() {
  return (process.env.CRATE_SITE_URL ?? 'https://cr8.audio').replace(
    /\/+$/,
    '',
  );
}

async function requireUser(ctx: ReadCtx, userId: Id<'users'>) {
  const user = await ctx.db.get(userId);
  if (!user) throw new ConvexError('Account not found');
  return user;
}

/** A playlist `user` owns, by the ID the tools hand out. */
async function ownedPlaylist(ctx: ReadCtx, user: Doc<'users'>, id: string) {
  const playlistId = ctx.db.normalizeId('playlists', id);
  const playlist = playlistId ? await ctx.db.get(playlistId) : null;
  if (!playlist || !(await isPlaylistOwner(ctx, user._id, playlist))) {
    throw new ConvexError(`Playlist not found: ${id}`);
  }
  return playlist;
}

async function resolveTrack(ctx: ReadCtx, id: string) {
  const trackId = ctx.db.normalizeId('tracks', id);
  if (trackId) return await ctx.db.get(trackId);
  return await ctx.db
    .query('tracks')
    .withIndex('by_old_id', (q) => q.eq('id', id))
    .first();
}

/** Release IDs are stored as strings or numbers depending on the import. */
function releaseIdVariants(releaseId: ReleaseId): ReleaseId[] {
  const asNumber = Number(releaseId);
  return Number.isFinite(asNumber) && String(asNumber) === String(releaseId)
    ? [String(releaseId), asNumber]
    : [String(releaseId)];
}

/**
 * Resolve track IDs to tracks on `user`'s records. Any ID that isn't one
 * fails the whole call, so a playlist never half-changes.
 */
async function libraryTracksByIds(
  ctx: ReadCtx,
  user: Doc<'users'>,
  ids: string[],
) {
  const ownerKey = await resolveCollectionOwnerKey(ctx, user);
  const tracks: Doc<'tracks'>[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const track = await resolveTrack(ctx, id);
    let owned = false;
    for (const releaseId of track
      ? releaseIdVariants(track.discogs_release_id)
      : []) {
      owned ||= !!(await ctx.db
        .query('user_releases')
        .withIndex('by_user_and_release', (q) =>
          q.eq('user_id', ownerKey).eq('discogs_release_id', releaseId),
        )
        .first());
    }
    if (track && owned) tracks.push(track);
    else missing.push(id);
  }
  if (missing.length) {
    throw new ConvexError(
      `Not tracks in your library: ${missing.join(', ')}. Use IDs from search_tracks.`,
    );
  }
  return tracks;
}

async function favoriteTrackIds(ctx: ReadCtx, user: Doc<'users'>) {
  const ids = new Set<Id<'tracks'>>();
  for (const playlist of await favoritesPlaylistsOf(ctx, user)) {
    for (const { track } of await getPlaylistTracks(ctx, playlist._id)) {
      ids.add(track._id);
    }
  }
  return ids;
}

/** Release years by release ID, looked up once per release. */
async function releaseYears(ctx: ReadCtx, releaseIds: Iterable<ReleaseId>) {
  const years = new Map<string, number | null>();
  for (const releaseId of releaseIds) {
    const key = String(releaseId);
    if (years.has(key)) continue;
    let year: number | null = null;
    for (const variant of releaseIdVariants(releaseId)) {
      const release = await ctx.db
        .query('discogs_releases')
        .withIndex('by_discogs_id', (q) => q.eq('discogs_release_id', variant))
        .first();
      if (release) {
        year =
          releaseYear(release.basic_release_data) ??
          releaseYear(release.discogs_release_data);
        break;
      }
    }
    years.set(key, year);
  }
  return years;
}

function toMcpTrack(
  track: Doc<'tracks'>,
  extra: { year: number | null; favorite?: boolean },
) {
  return {
    id: track._id,
    title: track.title,
    artist: track.artist,
    ...(track.extra_artists ? { extraArtists: track.extra_artists } : {}),
    genres: splitList(track.genres),
    styles: splitList(track.styles),
    year: extra.year,
    duration: track.duration || null,
    side: track.position || null,
    releaseId: String(track.discogs_release_id),
    ...(extra.favorite === undefined ? {} : { favorite: extra.favorite }),
    audioStatus: trackAudioStatus(track),
  };
}

function playlistLinks(playlist: Doc<'playlists'>) {
  const visibility = playlistVisibility(playlist);
  if (!isShared(visibility)) {
    return { visibility, shareUrl: null, embedUrl: null };
  }
  const publicId = publicIdOf(playlist);
  return {
    visibility,
    shareUrl: shareUrl(siteOrigin(), publicId),
    embedUrl: embedUrl(siteOrigin(), publicId),
  };
}

function totalDuration(tracks: Doc<'tracks'>[]) {
  const seconds = tracks
    .map((track) => durationSeconds(track.duration))
    .filter((value): value is number => value !== null);
  return {
    totalDuration: seconds.length
      ? formatSeconds(seconds.reduce((sum, value) => sum + value, 0))
      : null,
    tracksWithoutDuration: tracks.length - seconds.length,
  };
}

function playlistSummary(playlist: Doc<'playlists'>, trackCount: number) {
  return {
    id: playlist._id,
    title: playlist.title,
    description: playlist.description || null,
    isFavorites: isLegacyFlagSet(playlist.is_favorites),
    playMode: playlist.play_mode ?? 'in_order',
    trackCount,
    ...playlistLinks(playlist),
    updatedAt: playlist.updated_at ?? playlist.created_at ?? null,
  };
}

async function playlistDetail(ctx: ReadCtx, playlist: Doc<'playlists'>) {
  const rows = await getPlaylistTracks(ctx, playlist._id);
  const tracks = rows.map((row) => row.track);
  const years = await releaseYears(
    ctx,
    tracks.map((track) => track.discogs_release_id),
  );
  return {
    ...playlistSummary(playlist, tracks.length),
    ...totalDuration(tracks),
    tracks: tracks.map((track, index) => ({
      position: index + 1,
      ...toMcpTrack(track, {
        year: years.get(String(track.discogs_release_id)) ?? null,
      }),
    })),
  };
}

function embedInfo(playlist: Doc<'playlists'>) {
  const links = playlistLinks(playlist);
  if (!links.embedUrl) {
    return {
      playlistId: playlist._id,
      title: playlist.title,
      shared: false,
      visibility: links.visibility,
      embedUrl: null,
      shareUrl: null,
      iframe: null,
      message:
        "This playlist is private, so it has no embed. Call set_playlist_visibility with 'unlisted' (embeddable, not on your profile) or 'public' first.",
    };
  }
  return {
    playlistId: playlist._id,
    title: playlist.title,
    shared: true,
    ...links,
    iframe: embedCode(siteOrigin(), publicIdOf(playlist), playlist.title),
  };
}

// ---------------------------------------------------------------------------
// Tools

export async function libraryStats(
  ctx: ReadCtx,
  user: Doc<'users'>,
  { top = DEFAULT_TOP }: ToolInput<'list_library_stats'>,
) {
  const [tracks, favorites, playlists] = await Promise.all([
    libraryTracksOf(ctx, user),
    favoriteTrackIds(ctx, user),
    getPlaylistsForUser(ctx, user),
  ]);
  const releaseIds = new Map(
    tracks.map((track) => [
      String(track.discogs_release_id),
      track.discogs_release_id,
    ]),
  );
  const years = await releaseYears(ctx, releaseIds.values());
  const decades = new Map<number, number>();
  for (const track of tracks) {
    const decade = decadeOf(
      years.get(String(track.discogs_release_id)) ?? null,
    );
    if (decade !== null) decades.set(decade, (decades.get(decade) ?? 0) + 1);
  }
  const audio = { ready: 0, unverified: 0, pending: 0, unavailable: 0 };
  for (const track of tracks) audio[trackAudioStatus(track)]++;

  return {
    trackCount: tracks.length,
    releaseCount: releaseIds.size,
    artistCount: new Set(tracks.map((track) => track.artist)).size,
    favoriteCount: tracks.filter((track) => favorites.has(track._id)).length,
    playlistCount: playlists.filter(
      (playlist) => !isLegacyFlagSet(playlist.is_favorites),
    ).length,
    audio,
    genres: topCounts(
      tracks.flatMap((track) => splitList(track.genres)),
      top,
    ),
    styles: topCounts(
      tracks.flatMap((track) => splitList(track.styles)),
      top,
    ),
    decades: [...decades.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([decade, count]) => ({ decade: `${decade}s`, count })),
    topArtists: topCounts(
      tracks.map((track) => track.artist),
      top,
    ),
  };
}

export async function searchTracks(
  ctx: ReadCtx,
  user: Doc<'users'>,
  input: ToolInput<'search_tracks'>,
) {
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
  const offset = input.offset ?? 0;
  const [library, favorites, excluded] = await Promise.all([
    libraryTracksOf(ctx, user),
    favoriteTrackIds(ctx, user),
    input.excludePlaylistId
      ? ownedPlaylist(ctx, user, input.excludePlaylistId).then(
          async (playlist) =>
            new Set(
              (await getPlaylistTracks(ctx, playlist._id)).map(
                ({ track }) => track._id,
              ),
            ),
        )
      : Promise.resolve(new Set<Id<'tracks'>>()),
  ]);

  // A record can be in the collection twice; list each track once.
  const seen = new Set<Id<'tracks'>>();
  let matches = library.filter(
    (track) =>
      !seen.has(track._id) &&
      !!seen.add(track._id) &&
      !excluded.has(track._id) &&
      (!input.favoritesOnly || favorites.has(track._id)) &&
      (!input.playableOnly || trackAudioStatus(track) !== 'unavailable') &&
      matchesTrackFilters(track, input),
  );

  const needsAllYears = input.decade !== undefined || input.sort === 'year';
  let years = needsAllYears
    ? await releaseYears(
        ctx,
        matches.map((track) => track.discogs_release_id),
      )
    : new Map<string, number | null>();
  const yearOf = (track: Doc<'tracks'>) =>
    years.get(String(track.discogs_release_id)) ?? null;

  if (input.decade !== undefined) {
    const decade = decadeOf(input.decade);
    matches = matches.filter((track) => decadeOf(yearOf(track)) === decade);
  }

  const sort = input.sort ?? 'collection';
  if (sort === 'artist' || sort === 'title') {
    matches.sort((a, b) => fold(a[sort]).localeCompare(fold(b[sort])));
  } else if (sort === 'year') {
    // Unknown years last.
    matches.sort((a, b) => (yearOf(a) ?? 9999) - (yearOf(b) ?? 9999));
  }

  const page = matches.slice(offset, offset + limit);
  if (!needsAllYears) {
    years = await releaseYears(
      ctx,
      page.map((track) => track.discogs_release_id),
    );
  }

  return {
    libraryTrackCount: library.length,
    matched: matches.length,
    offset,
    limit,
    nextOffset: offset + limit < matches.length ? offset + limit : null,
    tracks: page.map((track) =>
      toMcpTrack(track, {
        year: yearOf(track),
        favorite: favorites.has(track._id),
      }),
    ),
  };
}

export async function listPlaylists(
  ctx: ReadCtx,
  user: Doc<'users'>,
  { includeFavorites = true }: ToolInput<'list_playlists'>,
) {
  const playlists = (await getPlaylistsForUser(ctx, user))
    .filter(
      (playlist) => includeFavorites || !isLegacyFlagSet(playlist.is_favorites),
    )
    .sort((a, b) =>
      (b.updated_at ?? b.created_at ?? '').localeCompare(
        a.updated_at ?? a.created_at ?? '',
      ),
    );
  return {
    playlists: await Promise.all(
      playlists.map(async (playlist) => {
        const rows = await ctx.db
          .query('playlist_tracks')
          .withIndex('by_playlist_position', (q) =>
            q.eq('playlist_id', playlist._id),
          )
          .collect();
        return playlistSummary(playlist, rows.length);
      }),
    ),
  };
}

export async function createPlaylist(
  ctx: MutationCtx,
  user: Doc<'users'>,
  input: ToolInput<'create_playlist'>,
) {
  const tracks = await libraryTracksByIds(ctx, user, input.trackIds ?? []);
  const { playlistId } = await insertPlaylistWithTracks(ctx, user, {
    title: input.title,
    description: input.description,
    trackIds: tracks.map((track) => track._id),
  });
  let playlist = (await ctx.db.get(playlistId))!;
  if (input.visibility && input.visibility !== 'private') {
    await applyPlaylistVisibility(ctx, playlist, input.visibility);
    playlist = (await ctx.db.get(playlistId))!;
  }
  return await playlistDetail(ctx, playlist);
}

export async function updatePlaylistTracks(
  ctx: MutationCtx,
  user: Doc<'users'>,
  input: ToolInput<'update_playlist_tracks'>,
) {
  if (!input.remove?.length && !input.add?.length && !input.order) {
    throw new ConvexError('Nothing to change: pass remove, add or order.');
  }
  const playlist = await ownedPlaylist(ctx, user, input.playlistId);

  // Rows in play order. Rows for deleted tracks and repeats of a track are
  // dropped along with this edit, so the playlist is one entry per track.
  const rows = await ctx.db
    .query('playlist_tracks')
    .withIndex('by_playlist_position', (q) => q.eq('playlist_id', playlist._id))
    .collect();
  const rowByTrack = new Map<string, Doc<'playlist_tracks'>>();
  for (const row of rows) {
    if (rowByTrack.has(row.track_id) || !(await ctx.db.get(row.track_id))) {
      await ctx.db.delete(row._id);
    } else {
      rowByTrack.set(row.track_id, row);
    }
  }
  const current = [...rowByTrack.keys()];

  // Accept legacy track IDs anywhere by mapping them to Convex IDs.
  const toId = async (id: string) => (await resolveTrack(ctx, id))?._id ?? id;
  const remove = await Promise.all((input.remove ?? []).map(toId));
  const order = input.order && (await Promise.all(input.order.map(toId)));
  const addTracks = await libraryTracksByIds(ctx, user, input.add ?? []);

  const plan = planPlaylistEdit(
    current,
    {
      remove,
      add: addTracks.map((track) => track._id),
      insertAt: input.insertAt,
      order,
    },
    MAX_PLAYLIST_TRACKS,
  );
  if (!plan.ok) throw new ConvexError(plan.error);

  for (const trackId of plan.removed) {
    await ctx.db.delete(rowByTrack.get(trackId)!._id);
  }
  const now = new Date().toISOString();
  for (const trackId of plan.added) {
    await ctx.db.insert('playlist_tracks', {
      id: crypto.randomUUID(),
      playlist_id: playlist._id,
      track_id: trackId as Id<'tracks'>,
      position: MAX_PLAYLIST_TRACKS + 1, // set just below
      created_at: now,
    });
  }
  await applyTrackOrder(ctx, playlist._id, plan.tracks as Id<'tracks'>[]);

  if (plan.added.length && isShared(playlistVisibility(playlist))) {
    await scheduleAudioMatching(
      ctx,
      playlist._id,
      plan.added as Id<'tracks'>[],
    );
  }

  return {
    changes: {
      removed: plan.removed.length,
      added: plan.added.length,
      skippedNotInPlaylist: plan.notInPlaylist,
      skippedAlreadyInPlaylist: plan.alreadyInPlaylist,
      reordered: !!input.order,
    },
    playlist: await playlistDetail(ctx, (await ctx.db.get(playlist._id))!),
  };
}

export async function setPlaylistVisibility(
  ctx: MutationCtx,
  user: Doc<'users'>,
  input: ToolInput<'set_playlist_visibility'>,
) {
  const playlist = await ownedPlaylist(ctx, user, input.playlistId);
  if (
    isLegacyFlagSet(playlist.is_favorites) &&
    input.visibility !== 'private'
  ) {
    throw new ConvexError(
      'Favorites stay private. Copy the tracks into a new playlist to share them.',
    );
  }
  await applyPlaylistVisibility(ctx, playlist, input.visibility);
  return embedInfo((await ctx.db.get(playlist._id))!);
}

// ---------------------------------------------------------------------------
// Internal functions the MCP HTTP action calls

const toolArgs = { userId: v.id('users'), input: v.any() };

export const runLibraryStats = internalQuery({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    libraryStats(ctx, await requireUser(ctx, userId), input),
});

export const runSearchTracks = internalQuery({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    searchTracks(ctx, await requireUser(ctx, userId), input),
});

export const runListPlaylists = internalQuery({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    listPlaylists(ctx, await requireUser(ctx, userId), input),
});

export const runGetPlaylist = internalQuery({
  args: toolArgs,
  handler: async (ctx, { userId, input }) => {
    const user = await requireUser(ctx, userId);
    const { playlistId } = input as ToolInput<'get_playlist'>;
    return playlistDetail(ctx, await ownedPlaylist(ctx, user, playlistId));
  },
});

export const runGetPlaylistEmbed = internalQuery({
  args: toolArgs,
  handler: async (ctx, { userId, input }) => {
    const user = await requireUser(ctx, userId);
    const { playlistId } = input as ToolInput<'get_playlist_embed'>;
    return embedInfo(await ownedPlaylist(ctx, user, playlistId));
  },
});

export const runCreatePlaylist = internalMutation({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    createPlaylist(ctx, await requireUser(ctx, userId), input),
});

export const runUpdatePlaylistTracks = internalMutation({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    updatePlaylistTracks(ctx, await requireUser(ctx, userId), input),
});

export const runSetPlaylistVisibility = internalMutation({
  args: toolArgs,
  handler: async (ctx, { userId, input }) =>
    setPlaylistVisibility(ctx, await requireUser(ctx, userId), input),
});
