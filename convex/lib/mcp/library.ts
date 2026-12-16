/**
 * Pure helpers the MCP tools use to filter, sort and summarise tracks.
 */

/** Lowercase without accents, so "ame" finds "Âme". */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

/** Tracks store Discogs genres and styles comma-separated. */
export function splitList(value: string | null | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** "5:32" or "1:02:03" in seconds; null when blank or unreadable. */
export function durationSeconds(duration: string | null | undefined) {
  const parts = (duration ?? '').trim().split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d+$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

export function formatSeconds(total: number): string {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = hours ? String(minutes).padStart(2, '0') : String(minutes);
  return `${hours ? `${hours}:` : ''}${mm}:${String(seconds).padStart(2, '0')}`;
}

/** A release's year from Discogs data, or null (Discogs uses 0 for unknown). */
export function releaseYear(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const info =
    record.basic_information && typeof record.basic_information === 'object'
      ? (record.basic_information as Record<string, unknown>)
      : record;
  const year = Number(info.year ?? record.year);
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null;
}

export function decadeOf(year: number | null): number | null {
  return year === null ? null : Math.floor(year / 10) * 10;
}

/** The most common values, most frequent first, ties alphabetical. */
export function topCounts(values: Iterable<string>, limit: number) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export interface SearchableTrack {
  title: string;
  artist: string;
  extra_artists?: string | null;
  genres?: string | null;
  styles?: string | null;
}

export interface TrackFilters {
  query?: string;
  artist?: string;
  genre?: string;
  style?: string;
}

/** Text filters: free text, artist substring, exact genre and style. */
export function matchesTrackFilters(
  track: SearchableTrack,
  filters: TrackFilters,
): boolean {
  if (filters.query) {
    const needle = fold(filters.query);
    const haystack = [
      track.title,
      track.artist,
      track.extra_artists,
      track.genres,
      track.styles,
    ];
    if (!haystack.some((field) => field && fold(field).includes(needle))) {
      return false;
    }
  }
  if (filters.artist) {
    const needle = fold(filters.artist);
    const artists = [track.artist, track.extra_artists];
    if (!artists.some((field) => field && fold(field).includes(needle))) {
      return false;
    }
  }
  if (filters.genre) {
    const wanted = fold(filters.genre);
    if (!splitList(track.genres).some((genre) => fold(genre) === wanted)) {
      return false;
    }
  }
  if (filters.style) {
    const wanted = fold(filters.style);
    if (!splitList(track.styles).some((style) => fold(style) === wanted)) {
      return false;
    }
  }
  return true;
}

/**
 * Apply removals, additions and a new order to a playlist's track list.
 * Returns the final order and what was skipped, or an error message.
 */
export function planPlaylistEdit<T extends string>(
  current: T[],
  edit: { remove?: T[]; add?: T[]; insertAt?: number; order?: T[] },
  maxTracks: number,
):
  | {
      ok: true;
      tracks: T[];
      removed: T[];
      added: T[];
      notInPlaylist: T[];
      alreadyInPlaylist: T[];
    }
  | { ok: false; error: string } {
  const removeSet = new Set(edit.remove ?? []);
  const currentSet = new Set(current);
  const removed = current.filter((id) => removeSet.has(id));
  const notInPlaylist = (edit.remove ?? []).filter((id) => !currentSet.has(id));
  const tracks = current.filter((id) => !removeSet.has(id));

  const kept = new Set(tracks);
  const added = (edit.add ?? []).filter((id) => !kept.has(id));
  const alreadyInPlaylist = (edit.add ?? []).filter((id) => kept.has(id));
  const insertAt = Math.min(edit.insertAt ?? tracks.length, tracks.length);
  tracks.splice(insertAt, 0, ...added);

  if (tracks.length > maxTracks) {
    return {
      ok: false,
      error: `A playlist can hold at most ${maxTracks} tracks; this edit would make ${tracks.length}.`,
    };
  }

  if (edit.order) {
    const finalSet = new Set(tracks);
    const orderSet = new Set(edit.order);
    const missing = tracks.filter((id) => !orderSet.has(id));
    const unknown = edit.order.filter((id) => !finalSet.has(id));
    if (missing.length || unknown.length) {
      return {
        ok: false,
        error: [
          'order must list every track in the playlist exactly once (after remove and add).',
          missing.length ? `Missing: ${missing.join(', ')}.` : '',
          unknown.length ? `Not in the playlist: ${unknown.join(', ')}.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      };
    }
    return {
      ok: true,
      tracks: [...edit.order],
      removed,
      added,
      notInPlaylist,
      alreadyInPlaylist,
    };
  }

  return { ok: true, tracks, removed, added, notInPlaylist, alreadyInPlaylist };
}
