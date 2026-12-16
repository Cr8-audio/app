/**
 * The Crate MCP tools: names, descriptions, input schemas and safety
 * annotations. What each tool does lives in convex/mcpData.ts; this file is
 * pure so the definitions and their validation can be unit-tested.
 */
import {
  array,
  boolean,
  enumeration,
  integer,
  object,
  optional,
  string,
  type Field,
} from './schema';

export type TokenScope = 'read' | 'write';

export const MAX_SEARCH_LIMIT = 50;
export const MAX_PLAYLIST_TRACKS = 500;
export const MAX_TRACKS_PER_CALL = 100;

const id = (description: string) =>
  string({ description, minLength: 1, maxLength: 64 });
const trackIds = (description: string, minItems = 0) =>
  array(id('A track ID from search_tracks or get_playlist.'), {
    description,
    minItems,
    maxItems: MAX_TRACKS_PER_CALL,
    unique: true,
  });
const playlistId = id('A playlist ID from list_playlists or create_playlist.');
const visibility = enumeration(
  ['private', 'unlisted', 'public'] as const,
  'private: only you. unlisted: anyone with the link or embed. public: also listed on your Crate profile.',
);

export const toolInputs = {
  list_library_stats: object({
    top: optional(
      integer({
        description:
          'How many genres, styles and artists to list (default 25).',
        minimum: 1,
        maximum: 100,
      }),
    ),
  }),
  search_tracks: object({
    query: optional(
      string({
        description:
          'Free text matched against title, artist, genres and styles.',
        maxLength: 200,
      }),
    ),
    artist: optional(
      string({ description: 'Artist name contains this.', maxLength: 200 }),
    ),
    genre: optional(
      string({
        description: 'Exact Discogs genre, e.g. "Jazz" or "Electronic".',
        maxLength: 100,
      }),
    ),
    style: optional(
      string({
        description:
          'Exact Discogs style, e.g. "Broken Beat", "Boogie", "Future Jazz".',
        maxLength: 100,
      }),
    ),
    decade: optional(
      integer({
        description: 'Release decade, e.g. 1980 for the 80s.',
        minimum: 1900,
        maximum: 2100,
      }),
    ),
    favoritesOnly: optional(boolean('Only tracks in your Favorites.')),
    playableOnly: optional(
      boolean(
        "Leave out tracks Crate searched and found no audio for (audioStatus 'unavailable'). 'pending' tracks get audio matched when their playlist is shared.",
      ),
    ),
    excludePlaylistId: optional(
      id('Leave out tracks already in this playlist.'),
    ),
    sort: optional(
      enumeration(
        ['collection', 'artist', 'title', 'year'] as const,
        'Result order (default: collection order).',
      ),
    ),
    limit: optional(
      integer({
        description: `Results per page (default 20, max ${MAX_SEARCH_LIMIT}).`,
        minimum: 1,
        maximum: MAX_SEARCH_LIMIT,
      }),
    ),
    offset: optional(
      integer({
        description: 'Skip this many results; use nextOffset from a page.',
        minimum: 0,
        maximum: 100_000,
      }),
    ),
  }),
  list_playlists: object({
    includeFavorites: optional(
      boolean('Include your Favorites list (default true).'),
    ),
  }),
  get_playlist: object({ playlistId }),
  create_playlist: object({
    title: string({
      description: 'Playlist name.',
      minLength: 1,
      maxLength: 120,
    }),
    description: optional(
      string({
        description: 'Notes shown with the playlist.',
        maxLength: 1000,
      }),
    ),
    trackIds: optional(
      trackIds(
        'Tracks to start with, in play order. All must be in your library.',
      ),
    ),
    visibility: optional(visibility),
  }),
  update_playlist_tracks: object({
    playlistId,
    remove: optional(trackIds('Tracks to take out of the playlist.')),
    add: optional(
      trackIds(
        'Tracks to add. All must be in your library. Already-present tracks are skipped.',
      ),
    ),
    insertAt: optional(
      integer({
        description:
          'Zero-based position to insert added tracks at (default: the end).',
        minimum: 0,
        maximum: MAX_PLAYLIST_TRACKS,
      }),
    ),
    order: optional(
      array(id('A track ID in the playlist.'), {
        description:
          'The complete new play order, applied after remove and add. Must list every track in the playlist exactly once.',
        maxItems: MAX_PLAYLIST_TRACKS,
        unique: true,
      }),
    ),
  }),
  set_playlist_visibility: object({ playlistId, visibility }),
  get_playlist_embed: object({ playlistId }),
} satisfies Record<string, Field<unknown>>;

export type ToolName = keyof typeof toolInputs;
export type ToolInput<N extends ToolName> = ReturnType<
  (typeof toolInputs)[N]['parse']
>;

export interface ToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

export interface ToolDefinition {
  name: ToolName;
  description: string;
  scope: TokenScope;
  annotations: ToolAnnotations;
}

const read = (title: string): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  openWorldHint: false,
});

export const TOOLS: ToolDefinition[] = [
  {
    name: 'list_library_stats',
    description:
      'Overview of your Crate library (your Discogs collection): track, release, artist, favorite and playlist counts, plus the most common genres, styles, decades and artists. Call this first to learn what the collection holds.',
    scope: 'read',
    annotations: read('Library overview'),
  },
  {
    name: 'search_tracks',
    description:
      'Search the tracks on your records. Combine free text with artist, exact genre/style, decade, favorites and playability filters. Results are paginated; pass nextOffset back as offset for more.',
    scope: 'read',
    annotations: read('Search library tracks'),
  },
  {
    name: 'list_playlists',
    description:
      'Your playlists with track counts, visibility and share/embed links.',
    scope: 'read',
    annotations: read('List playlists'),
  },
  {
    name: 'get_playlist',
    description:
      'One of your playlists with its tracks in play order, total duration and share/embed links.',
    scope: 'read',
    annotations: read('Get playlist'),
  },
  {
    name: 'create_playlist',
    description:
      'Create a playlist, optionally with tracks from your library in play order. New playlists are private unless you pass visibility.',
    scope: 'write',
    annotations: {
      title: 'Create playlist',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'update_playlist_tracks',
    description:
      "Edit a playlist's tracks in one step: remove tracks, add tracks (at the end or at insertAt), then optionally set the complete play order. Returns the updated playlist.",
    scope: 'write',
    annotations: {
      title: 'Update playlist tracks',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'set_playlist_visibility',
    description:
      'Make a playlist private, unlisted (anyone with the link or embed) or public (also on your profile). Sharing is needed before the embed works.',
    scope: 'write',
    annotations: {
      title: 'Set playlist visibility',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'get_playlist_embed',
    description:
      'The live https://cr8.audio/embed/<id> URL and iframe code for a shared playlist, ready to paste into a website. Private playlists have no embed until shared with set_playlist_visibility.',
    scope: 'read',
    annotations: read('Get playlist embed'),
  },
];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

/** The `tools/list` entries. */
export function listTools() {
  return TOOLS.map((tool) => ({
    name: tool.name,
    title: tool.annotations.title,
    description: tool.description,
    inputSchema: toolInputs[tool.name].schema,
    annotations: tool.annotations,
  }));
}
