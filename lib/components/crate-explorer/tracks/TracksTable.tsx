import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { Image } from '@unpic/react';
import {
  ArrowRight,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  ListPlus,
  Pause,
  Play,
  Plus,
  PlusCircle,
  Loader2,
  Rows3,
} from 'lucide-react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  PaginationState,
  SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { useConvex, useQuery } from 'convex/react';
import { toast } from 'sonner';
import { api } from '@/convex/_generated/api';
import { formatImportTime } from '@/convex/lib/importEstimate';
import { Button } from '@/lib/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/lib/components/ui/dialog';
import { Input } from '@/lib/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/lib/components/ui/select';
import useDebounce from '@/lib/hooks/useDebounce';
import { useFavorites } from '@/lib/hooks/useFavorites';
import { useLastDefined } from '@/lib/hooks/useLastDefined';
import { usePlaylists } from '@/lib/hooks/usePlaylists';
import { extendQueue } from '@/lib/player/extendQueue';
import { usePlayerStore } from '@/lib/stores';
import { CrateTrack } from '@/lib/types';
import { cn } from '@/lib/utils/tailwind';
import { SearchInput } from './SearchInput';
import { SelectionBar } from './SelectionBar';
import { StyleFilters, StyleTags } from './StyleFilters';

const columnHelper = createColumnHelper<CrateTrack>();

/**
 * Width and visibility per column of the desktop table, on both the header
 * and the cells (a fixed table takes its widths from the first row). The
 * track column takes what is left. Artist folds into the track column below
 * lg, and genre shows from xl, so the time and actions always fit.
 */
const COLUMN_CLASS: Record<string, string> = {
  select: 'w-10 pr-0',
  favorite: 'w-11 px-0',
  artist: 'hidden w-[22%] lg:table-cell',
  genre: 'hidden w-[20%] xl:table-cell',
  duration: 'w-16 xl:w-[4.5rem]',
  actions: 'w-[6.25rem] pl-0 text-right',
};

function formatArtists(artist: string, extraArtists: string | null) {
  return extraArtists ? `${artist}, ${extraArtists}` : artist;
}

/** The Convex ID playlists store; library rows carry it as `_id`. */
function trackKey(track: CrateTrack) {
  return (track as CrateTrack & { _id?: string })._id ?? track.id;
}

const PAGE_SIZES = [25, 50, 100];

export default function TracksTable() {
  const { username } = useParams({ strict: false });
  // Tracklists arrive from Discogs a batch at a time after each sync.
  const progress = useQuery(api.releaseTracks.getTracklistProgress);
  const isImporting = !!progress && progress.ready < progress.total;

  const {
    playlists: convexPlaylists,
    addTracksToPlaylist,
    createPlaylistWithTracks,
    isLoading: playlistsLoading,
  } = usePlaylists();
  const {
    playingTrackId,
    isPlaying,
    togglePlayPause,
    initializePlayer,
    addToQueue,
    setQueue,
  } = usePlayerStore();
  const { isFavorite: checkIsFavorite, toggleFavorite } = useFavorites();

  const [searchQuery, setSearchQuery] = useState('');
  const [style, setStyle] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: PAGE_SIZES[0],
  });
  // Picked tracks by Convex ID, in the order they were picked. Picks stay
  // across pages, searches and filters, so a set can be gathered from
  // several corners of the crate.
  const [picks, setPicks] = useState<Map<string, CrateTrack>>(new Map());
  const facets = useQuery(api.tracks.getLibraryFacets, {});

  // Search, sorting and paging run on the server, which sends one page.
  const search = useDebounce(searchQuery.trim(), 250);
  const sortBy = sorting[0]?.id;
  const libraryOrder = {
    search: search || undefined,
    style: style ?? undefined,
    favoritesOnly: favoritesOnly || undefined,
    sortBy: sortBy === 'title' || sortBy === 'artist' ? sortBy : undefined,
    sortDesc: sorting[0]?.desc,
  } as const;
  const library = useLastDefined(
    useQuery(api.tracks.listLibrary, {
      ...libraryOrder,
      pageIndex: pagination.pageIndex,
      pageSize: pagination.pageSize,
    }),
  );
  const pageTracks = useMemo(
    () => (library?.tracks ?? []) as CrateTrack[],
    [library],
  );
  const firstPage = () =>
    setPagination((current) => ({ ...current, pageIndex: 0 }));
  const changeSearch = (value: string) => {
    setSearchQuery(value);
    firstPage();
  };
  const changeStyle = (value: string | null) => {
    setStyle(value);
    firstPage();
  };
  const changeFavoritesOnly = (value: boolean) => {
    setFavoritesOnly(value);
    firstPage();
  };
  const hasFilters = Boolean(searchQuery || style || favoritesOnly);
  const clearFilters = () => {
    setSearchQuery('');
    setStyle(null);
    setFavoritesOnly(false);
    firstPage();
  };

  const isPicked = (track: CrateTrack) => picks.has(trackKey(track));
  const togglePick = (track: CrateTrack) =>
    setPicks((current) => {
      const next = new Map(current);
      const key = trackKey(track);
      if (next.has(key)) next.delete(key);
      else next.set(key, track);
      return next;
    });
  const allPageTracksPicked =
    pageTracks.length > 0 && pageTracks.every(isPicked);
  const togglePickPage = () =>
    setPicks((current) => {
      const next = new Map(current);
      for (const track of pageTracks) {
        if (allPageTracksPicked) next.delete(trackKey(track));
        else next.set(trackKey(track), track);
      }
      return next;
    });
  const clearPicks = () => setPicks(new Map());

  const [isCreatingPlaylist, setIsCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  // The tracks the playlist dialogs act on: one row's, or the picks.
  const [targetTracks, setTargetTracks] = useState<CrateTrack[]>([]);
  const [isSavingPlaylist, setIsSavingPlaylist] = useState(false);
  const [showPlaylistOptions, setShowPlaylistOptions] = useState(false);
  const targetsArePicks =
    targetTracks.length > 0 &&
    targetTracks.every(isPicked) &&
    targetTracks.length === picks.size;
  const [isTogglingFavorite, setIsTogglingFavorite] = useState<string | null>(
    null,
  );
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    initializePlayer();
  }, [initializePlayer]);

  // The rest of the library in this search and sort, for the player to
  // carry on past the page. Loaded on the first play, once per view.
  const convex = useConvex();
  const libraryQueue = useRef<{ view: string; tracks: Promise<CrateTrack[]> }>(
    undefined,
  );
  const loadLibraryQueue = () => {
    const view = JSON.stringify(libraryOrder);
    if (libraryQueue.current?.view !== view) {
      libraryQueue.current = {
        view,
        tracks: convex.query(
          api.tracks.listLibraryQueue,
          libraryOrder,
        ) as Promise<CrateTrack[]>,
      };
    }
    return libraryQueue.current.tracks;
  };

  const handlePlayToggle = async (track: CrateTrack) => {
    try {
      // A row plays on through the library from there, like a playlist
      // does. It starts from this page and the rest follows once loaded.
      if (usePlayerStore.getState().playingTrackId !== track.id) {
        const page = pageTracks;
        setQueue(
          page,
          page.findIndex((item) => item.id === track.id),
        );
        loadLibraryQueue()
          .then((all) => extendQueue(page, all))
          .catch((error) => {
            libraryQueue.current = undefined;
            console.error('Could not queue the rest of the library:', error);
          });
      }

      const didStart = await togglePlayPause(track);
      if (!didStart) {
        toast.error('No playable audio found for this track');
      }
    } catch (error) {
      console.error('Error playing track:', error);
      toast.error('Failed to play track');
    }
  };

  const handleAddToQueue = (track: CrateTrack) => {
    addToQueue(track);
    toast.success(`Added “${track.title}” to queue`);
  };

  const handleToggleFavorite = async (track: CrateTrack) => {
    setIsTogglingFavorite(track.id);
    try {
      const wasFavorite = checkIsFavorite(track.id);
      await toggleFavorite(track.id);
      toast.success(
        wasFavorite ? 'Removed from favorites' : 'Added to favorites',
      );
    } catch (error) {
      console.error('Error toggling favorite:', error);
      toast.error('Failed to update favorites');
    } finally {
      setIsTogglingFavorite(null);
    }
  };

  const openPlaylistOptions = (tracks: CrateTrack[]) => {
    setTargetTracks(tracks);
    setShowPlaylistOptions(true);
  };
  const openNewPlaylist = (tracks: CrateTrack[]) => {
    setTargetTracks(tracks);
    setIsCreatingPlaylist(true);
  };

  const handleAddToPlaylist = async (playlistId: string) => {
    if (targetTracks.length === 0) return;
    try {
      await addTracksToPlaylist(playlistId, targetTracks.map(trackKey));
      setShowPlaylistOptions(false);
      if (targetsArePicks) clearPicks();
    } catch (error) {
      console.error('Failed to add to playlist:', error);
    }
  };

  const handleCreateNewPlaylist = async () => {
    if (!newPlaylistName.trim() || isSavingPlaylist) return;

    setIsSavingPlaylist(true);
    try {
      await createPlaylistWithTracks(
        newPlaylistName.trim(),
        targetTracks.map(trackKey),
      );
      if (targetsArePicks) clearPicks();
      setNewPlaylistName('');
      setIsCreatingPlaylist(false);
      setTargetTracks([]);
    } catch (error) {
      console.error('Failed to create playlist:', error);
    } finally {
      setIsSavingPlaylist(false);
    }
  };

  const pickedTracks = [...picks.values()];
  const playPicks = async () => {
    setQueue(pickedTracks, 0);
    const didStart = await togglePlayPause(pickedTracks[0]);
    if (!didStart) toast.error('No playable audio found for this track');
  };
  const queuePicks = () => {
    for (const track of pickedTracks) addToQueue(track);
    toast.success(
      `Queued ${pickedTracks.length} ${pickedTracks.length === 1 ? 'track' : 'tracks'}`,
    );
  };

  // Rebuilt every render on purpose. The cells call handlers that read the
  // page on screen, the favorites and the player; a memo keyed on the player
  // alone kept the first render's empty page and favorites after a remount
  // (switching tabs), so a play queued nothing and hearts showed stale.
  const columns = [
    columnHelper.display({
      id: 'select',
      header: () => (
        <input
          type="checkbox"
          checked={allPageTracksPicked}
          onChange={togglePickPage}
          aria-label="Pick every track on this page"
          className="h-4 w-4 cursor-pointer accent-primary"
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          checked={isPicked(row.original)}
          onChange={() => togglePick(row.original)}
          aria-label={`Pick ${row.original.title}`}
          className="h-4 w-4 cursor-pointer accent-primary"
        />
      ),
    }),
    columnHelper.display({
      id: 'favorite',
      header: '',
      cell: ({ row }) => {
        const track = row.original;
        const isFavorite = checkIsFavorite(track.id);
        return (
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-full"
            onClick={() => handleToggleFavorite(track)}
            disabled={isTogglingFavorite === track.id}
            aria-label={
              isFavorite ? 'Remove from favorites' : 'Add to favorites'
            }
          >
            <Heart
              className={cn(
                'h-4 w-4 transition-colors',
                isFavorite
                  ? 'fill-primary text-primary'
                  : 'text-muted-foreground',
              )}
            />
          </Button>
        );
      },
    }),
    columnHelper.accessor((row) => row.title, {
      id: 'title',
      header: ({ column }) => (
        <button
          type="button"
          className="flex items-center gap-1.5 transition-colors hover:text-foreground"
          onClick={() => column.toggleSorting()}
        >
          Track
          <ArrowUpDown className="h-3.5 w-3.5" />
        </button>
      ),
      cell: ({ row }) => {
        const track = row.original;
        const isCurrent = playingTrackId === track.id;
        return (
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => void handlePlayToggle(track)}
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors',
                isCurrent
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-foreground hover:bg-primary hover:text-primary-foreground',
                'disabled:cursor-not-allowed disabled:opacity-40',
              )}
              aria-label={isCurrent && isPlaying ? 'Pause track' : 'Play track'}
            >
              {isCurrent && isPlaying ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="ml-0.5 h-4 w-4" />
              )}
            </button>
            <div className="hidden h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-muted lg:block">
              {track.artwork ? (
                <Image
                  src={track.artwork}
                  alt=""
                  width={44}
                  height={44}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <Rows3 className="h-4 w-4 text-muted-foreground" />
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p
                className="truncate text-sm font-medium text-foreground"
                title={track.title}
              >
                {track.title}
              </p>
              {/* Below lg the artist column folds in here. */}
              <p className="mt-0.5 truncate text-xs text-muted-foreground lg:hidden">
                {formatArtists(track.artist, track.extra_artists)}
              </p>
              {track.position && (
                <p className="mt-0.5 hidden truncate text-xs text-muted-foreground lg:block">
                  Track {track.position}
                </p>
              )}
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor((row) => row.artist, {
      id: 'artist',
      header: ({ column }) => (
        <button
          type="button"
          className="flex items-center gap-1.5 transition-colors hover:text-foreground"
          onClick={() => column.toggleSorting()}
        >
          Artist
          <ArrowUpDown className="h-3.5 w-3.5" />
        </button>
      ),
      cell: ({ row }) => (
        <p
          className="truncate text-sm text-muted-foreground"
          title={formatArtists(row.original.artist, row.original.extra_artists)}
        >
          {formatArtists(row.original.artist, row.original.extra_artists)}
        </p>
      ),
    }),
    columnHelper.accessor((row) => row.styles, {
      id: 'genre',
      header: 'Style',
      cell: ({ row }) => (
        <StyleTags
          styles={row.original.styles}
          genres={row.original.genres}
          activeStyle={style}
          onSelect={(value) => changeStyle(value === style ? null : value)}
        />
      ),
    }),
    columnHelper.accessor((row) => row.duration, {
      id: 'duration',
      header: 'Time',
      cell: ({ getValue }) => (
        <span className="text-sm tabular-nums text-muted-foreground">
          {getValue() || '—'}
        </span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const track = row.original;
        return (
          <div className="flex items-center justify-end gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 rounded-full"
              onClick={() => handleAddToQueue(track)}
              title="Add to queue"
              aria-label={`Add ${track.title} to queue`}
            >
              <ListPlus className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 rounded-full"
              onClick={() => openPlaylistOptions([track])}
              title="Add to playlist"
              aria-label={`Add ${track.title} to playlist`}
            >
              <PlusCircle className="h-4 w-4" />
            </Button>
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: pageTracks,
    columns,
    state: { sorting, pagination },
    manualSorting: true,
    manualPagination: true,
    pageCount: library?.pageCount ?? 1,
    onSortingChange: (updater) => {
      setSorting(updater);
      firstPage();
    },
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
  });

  if (library === undefined) {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="h-5 w-28 animate-pulse rounded bg-muted" />
          <div className="h-11 w-full max-w-md animate-pulse rounded-xl bg-muted" />
        </div>
        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
          {Array.from({ length: 7 }).map((_, index) => (
            <div
              key={index}
              className="flex h-20 items-center gap-4 border-b border-border/60 px-4 last:border-b-0"
            >
              <div className="h-10 w-10 animate-pulse rounded-full bg-muted" />
              <div className="h-11 w-11 animate-pulse rounded-lg bg-muted" />
              <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const visibleRows = table.getRowModel().rows;
  const filteredCount = library.filteredTotal;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium text-foreground">
            {library.total} {library.total === 1 ? 'track' : 'tracks'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isImporting ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin" />
                Importing tracklists from Discogs: {progress.ready} of{' '}
                {progress.total} records ready,{' '}
                {formatImportTime(progress.minutesLeft)} left
              </span>
            ) : (
              'Tap a style to dig, tick tracks to gather a set.'
            )}
          </p>
        </div>
        <div className="w-full sm:max-w-md">
          <SearchInput
            ref={searchInputRef}
            value={searchQuery}
            onChange={changeSearch}
            placeholder="Search artist, title or style…"
          />
        </div>
      </div>

      {facets && facets.styles.length > 0 && (
        <StyleFilters
          styles={facets.styles}
          favoriteCount={facets.favoriteCount}
          style={style}
          favoritesOnly={favoritesOnly}
          onStyleChange={changeStyle}
          onFavoritesOnlyChange={changeFavoritesOnly}
        />
      )}

      {visibleRows.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-border bg-card/50 px-6 py-16 text-center">
          <Rows3 className="mx-auto h-7 w-7 text-muted-foreground" />
          <h2 className="mt-5 text-lg font-semibold text-foreground">
            {hasFilters
              ? 'No tracks match those filters'
              : isImporting
                ? 'Your tracks are on their way'
                : 'No tracks saved yet'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
            {hasFilters
              ? 'Try another artist, title or style, or clear the filters.'
              : isImporting
                ? `Crate is fetching the tracklists for your ${progress.total} records from Discogs, ${formatImportTime(progress.minutesLeft)} in all. Tracks appear here as each record arrives.`
                : 'Explore your Discogs collection to find the music you want close at hand.'}
          </p>
          {hasFilters ? (
            <Button
              variant="outline"
              className="mt-6 rounded-full"
              onClick={clearFilters}
            >
              Clear filters
            </Button>
          ) : (
            <Link
              to="/$username/collection"
              params={{ username: username ?? '' }}
              className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Explore Discogs
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {visibleRows.map((row) => {
              const track = row.original;
              const isCurrent = playingTrackId === track.id;
              const isFavorite = checkIsFavorite(track.id);
              return (
                <article
                  key={track.id}
                  className={cn(
                    'rounded-2xl border bg-card p-3',
                    isPicked(track)
                      ? 'border-primary bg-primary/[0.04]'
                      : isCurrent
                        ? 'border-primary/40'
                        : 'border-border/70',
                  )}
                >
                  <div className="flex items-center gap-3">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-muted">
                      {track.artwork ? (
                        <Image
                          src={track.artwork}
                          alt=""
                          width={64}
                          height={64}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Rows3 className="h-5 w-5 text-muted-foreground" />
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePlayToggle(track)}
                        className="absolute inset-0 flex items-center justify-center bg-black/40 text-white disabled:opacity-40"
                        aria-label={
                          isCurrent && isPlaying ? 'Pause track' : 'Play track'
                        }
                      >
                        {isCurrent && isPlaying ? (
                          <Pause className="h-5 w-5" />
                        ) : (
                          <Play className="h-5 w-5" />
                        )}
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-foreground">
                        {track.title}
                      </h3>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {formatArtists(track.artist, track.extra_artists)}
                      </p>
                      <div className="mt-1.5">
                        <StyleTags
                          styles={track.styles}
                          genres={track.genres}
                          activeStyle={style}
                          onSelect={(value) =>
                            changeStyle(value === style ? null : value)
                          }
                        />
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-10 w-10 shrink-0 rounded-full"
                      onClick={() => handleToggleFavorite(track)}
                      disabled={isTogglingFavorite === track.id}
                      aria-label={
                        isFavorite
                          ? 'Remove from favorites'
                          : 'Add to favorites'
                      }
                    >
                      <Heart
                        className={cn(
                          'h-4 w-4',
                          isFavorite
                            ? 'fill-primary text-primary'
                            : 'text-muted-foreground',
                        )}
                      />
                    </Button>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2">
                    <label className="flex min-h-10 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={isPicked(track)}
                        onChange={() => togglePick(track)}
                        aria-label={`Pick ${track.title}`}
                        className="h-4 w-4 accent-primary"
                      />
                      <span className="tabular-nums">
                        {track.duration || '—'}
                      </span>
                    </label>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-10 rounded-lg px-3"
                        onClick={() => handleAddToQueue(track)}
                      >
                        <ListPlus className="mr-2 h-4 w-4" />
                        Queue
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-10 rounded-lg px-3"
                        onClick={() => openPlaylistOptions([track])}
                      >
                        <PlusCircle className="mr-2 h-4 w-4" />
                        Playlist
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="hidden overflow-hidden rounded-2xl border border-border/70 bg-card md:block">
            {/* Fixed layout: the columns share the width they are given, and
                long text truncates instead of pushing the actions off. */}
            <table className="w-full table-fixed">
              <thead className="border-b border-border/70 bg-muted/40">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => (
                      <th
                        key={header.id}
                        scope="col"
                        className={cn(
                          'px-3 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground',
                          COLUMN_CLASS[header.column.id],
                        )}
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-border/60">
                {visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    className={cn(
                      'transition-colors hover:bg-muted/35',
                      playingTrackId === row.original.id &&
                        'bg-primary/[0.035]',
                      isPicked(row.original) && 'bg-primary/[0.06]',
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td
                        key={cell.id}
                        className={cn(
                          'px-3 py-3',
                          COLUMN_CLASS[cell.column.id],
                        )}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {filteredCount > 0 && (
        <div className="flex flex-col gap-3 border-t border-border/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Showing {visibleRows.length} of {filteredCount}{' '}
            {filteredCount === 1 ? 'track' : 'tracks'}
          </p>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <Select
              value={String(table.getState().pagination.pageSize)}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger className="h-9 w-[118px] rounded-lg text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZES.map((pageSize) => (
                  <SelectItem key={pageSize} value={String(pageSize)}>
                    {pageSize} per page
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-xs tabular-nums text-muted-foreground">
              {table.getState().pagination.pageIndex + 1} /{' '}
              {Math.max(table.getPageCount(), 1)}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-lg"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 rounded-lg"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      )}

      <SelectionBar
        count={picks.size}
        onPlay={() => void playPicks()}
        onQueue={queuePicks}
        onAddToPlaylist={() => openPlaylistOptions(pickedTracks)}
        onNewPlaylist={() => openNewPlaylist(pickedTracks)}
        onClear={clearPicks}
      />

      <Dialog open={showPlaylistOptions} onOpenChange={setShowPlaylistOptions}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {targetTracks.length > 1
                ? `Add ${targetTracks.length} tracks to a playlist`
                : 'Add to playlist'}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-2 py-3">
            {convexPlaylists.length > 0 ? (
              convexPlaylists.map((playlist) => {
                const playlistId = playlist._id || playlist.id;
                return (
                  <Button
                    key={playlistId}
                    variant="outline"
                    className="min-h-11 justify-start rounded-xl"
                    onClick={() => void handleAddToPlaylist(playlistId)}
                  >
                    <ListPlus className="mr-2 h-4 w-4" />
                    {playlist.title || playlist.name}
                  </Button>
                );
              })
            ) : (
              <p className="py-4 text-center text-sm text-muted-foreground">
                {playlistsLoading ? 'Loading playlists…' : 'No playlists yet'}
              </p>
            )}
            <Button
              variant="ghost"
              className="min-h-11 justify-start rounded-xl"
              onClick={() => {
                setIsCreatingPlaylist(true);
                setShowPlaylistOptions(false);
              }}
            >
              <Plus className="mr-2 h-4 w-4" />
              Create a new playlist
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={isCreatingPlaylist} onOpenChange={setIsCreatingPlaylist}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {targetTracks.length > 1
                ? `New playlist from ${targetTracks.length} tracks`
                : 'Create a playlist'}
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Input
              placeholder="Playlist name"
              value={newPlaylistName}
              onChange={(event) => setNewPlaylistName(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  newPlaylistName.trim() &&
                  !isSavingPlaylist
                ) {
                  handleCreateNewPlaylist();
                }
                if (event.key === 'Escape') setIsCreatingPlaylist(false);
              }}
              disabled={isSavingPlaylist}
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsCreatingPlaylist(false)}
              disabled={isSavingPlaylist}
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateNewPlaylist}
              disabled={!newPlaylistName.trim() || isSavingPlaylist}
            >
              {isSavingPlaylist ? 'Creating…' : 'Create playlist'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
