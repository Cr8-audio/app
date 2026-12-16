import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useConvex, useQuery } from 'convex/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TracksTable from '@/lib/components/crate-explorer/tracks/TracksTable';
import { usePlayerStore } from '@/lib/stores';
import { installFakePlayer, playingId, track } from '../../setup/player';

vi.mock('convex/react', () => ({ useQuery: vi.fn(), useConvex: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useParams: () => ({ username: 'paprika' }),
}));
const addTracksToPlaylist = vi.fn(async () => ({ added: 0, skipped: 0 }));
const createPlaylistWithTracks = vi.fn(async () => 'new-playlist');
vi.mock('@/lib/hooks/usePlaylists', () => ({
  usePlaylists: () => ({
    playlists: [{ _id: 'p1', title: 'Paprika Selects' }],
    isLoading: false,
    addTracksToPlaylist,
    createPlaylistWithTracks,
  }),
}));
// Like the real hook, each render gets a lookup over that render's favorites.
const favorites = new Set<string>();
vi.mock('@/lib/hooks/useFavorites', () => ({
  useFavorites: () => {
    const current = new Set(favorites);
    return {
      toggleFavorite: vi.fn(),
      isFavorite: (id: string) => current.has(id),
    };
  },
}));

// A library of 25 tracks, shown ten to a page.
const library = Array.from({ length: 25 }, (_, i) => track(`t${i}`));
const page = library.slice(0, 10);
const player = () => usePlayerStore.getState();
const loadLibrary = vi.fn();

/** Click the play button on a row of the table. */
const playRow = (title: string) =>
  fireEvent.click(
    screen
      .getByRole('row', { name: new RegExp(title) })
      .querySelector('button[aria-label="Play track"]')!,
  );

beforeEach(() => {
  installFakePlayer();
  loadLibrary.mockResolvedValue(library);
  vi.mocked(useConvex).mockReturnValue({
    query: loadLibrary,
  } as unknown as ReturnType<typeof useConvex>);
  vi.mocked(useQuery).mockImplementation(((query: never) => {
    switch (getFunctionName(query)) {
      case 'tracks:listLibrary':
        return {
          tracks: page,
          total: 25,
          filteredTotal: 25,
          pageIndex: 0,
          pageCount: 3,
        };
      case 'tracks:getLibraryFacets':
        return {
          styles: [
            { name: 'Broken Beat', count: 12 },
            { name: 'Boogie', count: 9 },
          ],
          favoriteCount: 4,
        };
      default:
        return { total: 3, ready: 3, minutesLeft: 0 };
    }
  }) as typeof useQuery);
});

afterEach(() => {
  player().reset();
  favorites.clear();
  vi.clearAllMocks();
});

/** Mount the table before its data arrives, as on switching tabs, then load it. */
function renderBeforeLoad() {
  const loaded = vi.mocked(useQuery).getMockImplementation()!;
  let isLoaded = false;
  vi.mocked(useQuery).mockImplementation(((query: never, args: never) =>
    isLoaded ? loaded(query, args) : undefined) as typeof useQuery);
  const view = render(<TracksTable />);
  isLoaded = true;
  return view;
}

describe('playing from the library table', () => {
  it('plays on through the rest of the page and into the library', async () => {
    render(<TracksTable />);
    playRow('Track t8');

    await waitFor(() => expect(playingId()).toBe('t8'));
    await waitFor(() => expect(player().queue).toHaveLength(25));

    await player().playNext();
    expect(playingId()).toBe('t9');
    // Past the last row on screen.
    await player().playNext();
    expect(playingId()).toBe('t10');
  });

  it('asks for the library in the order the table shows it, once', async () => {
    render(<TracksTable />);
    playRow('Track t1');
    await waitFor(() => expect(playingId()).toBe('t1'));
    playRow('Track t4');
    await waitFor(() => expect(playingId()).toBe('t4'));

    expect(loadLibrary).toHaveBeenCalledTimes(1);
    const [query, args] = loadLibrary.mock.calls[0];
    expect(getFunctionName(query)).toBe('tracks:listLibraryQueue');
    expect(args).toEqual({
      search: undefined,
      sortBy: undefined,
      sortDesc: undefined,
    });
  });

  it('still plays the page when the rest of the library fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    loadLibrary.mockRejectedValue(new Error('offline'));
    render(<TracksTable />);
    playRow('Track t8');

    await waitFor(() => expect(playingId()).toBe('t8'));
    await player().playNext();
    expect(playingId()).toBe('t9');
    expect(player().queue).toHaveLength(10);
  });

  it('queues a track to play next without interrupting', async () => {
    render(<TracksTable />);
    playRow('Track t1');
    await waitFor(() => expect(playingId()).toBe('t1'));

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Add Track t7 to queue' })[0],
    );
    expect(playingId()).toBe('t1');
    await player().playNext();
    expect(playingId()).toBe('t7');
    await player().playNext();
    expect(playingId()).toBe('t2');
  });
});

// Issue #106: coming back to the tracks tab, rows were built from the first,
// empty render and never rebuilt until the player changed.
describe('after the table mounts before its data (switching tabs)', () => {
  it('plays on through the library from the first click', async () => {
    const { rerender } = renderBeforeLoad();
    rerender(<TracksTable />);
    playRow('Track t8');

    await waitFor(() => expect(playingId()).toBe('t8'));
    await waitFor(() => expect(player().queue).toHaveLength(25));
    await player().playNext();
    expect(playingId()).toBe('t9');
  });

  it('shows the favorites that loaded after it', () => {
    const { rerender } = renderBeforeLoad();
    rerender(<TracksTable />);
    favorites.add('t1');
    rerender(<TracksTable />);

    const row = screen.getByRole('row', { name: /Track t1/ });
    expect(
      row.querySelector('button[aria-label="Remove from favorites"]'),
    ).not.toBeNull();
  });
});

/** The arguments of the latest library page request. */
const lastLibraryArgs = () =>
  vi
    .mocked(useQuery)
    .mock.calls.filter(
      ([query]) => getFunctionName(query as never) === 'tracks:listLibrary',
    )
    .at(-1)?.[1];

const pick = (title: string) =>
  fireEvent.click(
    screen
      .getByRole('row', { name: new RegExp(`${title}$|${title}\\b`) })
      .querySelector(`input[aria-label="Pick ${title}"]`)!,
  );

describe('curating from the library table', () => {
  it('picks a range in click order and removes a pick from the review dialog', () => {
    render(<TracksTable />);
    const rows = screen.getAllByRole('row').slice(1);
    fireEvent.click(rows[5]);
    fireEvent.click(rows[2].querySelector('input')!, { shiftKey: true });
    fireEvent.click(screen.getByText('4 picked'));
    const items = screen.getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('p')?.textContent)).toEqual([
      'Track t5',
      'Track t4',
      'Track t3',
      'Track t2',
    ]);
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Track t4 from picks' }),
    );
    expect(screen.getByText('3 picked')).toBeTruthy();
    expect(rows[4].querySelector('input')?.checked).toBe(false);
  });

  it('keeps actions independent of picks and clears filters without losing picks', () => {
    render(<TracksTable />);
    const rows = screen.getAllByRole('row').slice(1);
    fireEvent.click(rows[0].querySelector('p')!);
    fireEvent.click(rows[1].querySelector('button[title="Add to queue"]')!);
    expect(screen.getByText('1 picked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Boogie/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Favorites/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(lastLibraryArgs()).toMatchObject({
      style: undefined,
      favoritesOnly: undefined,
    });
    expect(screen.getByText('1 picked')).toBeTruthy();
  });

  it('filters by a style chip or a row tag, and by favorites', () => {
    render(<TracksTable />);
    fireEvent.click(screen.getByRole('button', { name: /^Broken Beat/ }));
    expect(lastLibraryArgs()).toMatchObject({
      style: 'Broken Beat',
      pageIndex: 0,
    });

    // Tapping the active style again clears it.
    fireEvent.click(screen.getByRole('button', { name: /^Broken Beat/ }));
    expect(lastLibraryArgs()).toMatchObject({ style: undefined });

    fireEvent.click(screen.getByRole('button', { name: /^Favorites/ }));
    expect(lastLibraryArgs()).toMatchObject({ favoritesOnly: true });
  });

  it('filters from a style tag on a row', () => {
    page[0] = track('t0', { styles: 'Future Jazz,Broken Beat' });
    try {
      render(<TracksTable />);
      fireEvent.click(
        screen.getAllByRole('button', { name: 'Show only Future Jazz' })[0],
      );
      expect(lastLibraryArgs()).toMatchObject({ style: 'Future Jazz' });
      // Shown as a chip even though it isn't a top style.
      expect(
        screen.getByRole('button', { name: /^Future Jazz/, pressed: true }),
      ).toBeTruthy();
    } finally {
      page[0] = library[0];
    }
  });

  it('gathers picks into a new playlist, in the order picked', async () => {
    render(<TracksTable />);
    pick('Track t3');
    pick('Track t1');
    pick('Track t7');
    pick('Track t7'); // unpicked again
    expect(screen.getByText('2 picked')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /New playlist/ }));
    fireEvent.change(screen.getByPlaceholderText('Playlist name'), {
      target: { value: 'Paprika Selects' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create playlist' }));

    await waitFor(() =>
      expect(createPlaylistWithTracks).toHaveBeenCalledWith('Paprika Selects', [
        't3',
        't1',
      ]),
    );
    await waitFor(() => expect(screen.queryByText('2 picked')).toBeNull());
  });

  it('adds every pick on the page to an existing playlist', async () => {
    render(<TracksTable />);
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'Pick every track on this page' }),
    );
    expect(screen.getByText('10 picked')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Add to playlist/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Paprika Selects' }));

    await waitFor(() =>
      expect(addTracksToPlaylist).toHaveBeenCalledWith(
        'p1',
        page.map((item) => item.id),
      ),
    );
  });

  it('plays the picks as a queue', async () => {
    render(<TracksTable />);
    pick('Track t5');
    pick('Track t2');
    fireEvent.click(screen.getByRole('button', { name: 'Play picked tracks' }));
    await waitFor(() => expect(playingId()).toBe('t5'));
    expect(player().queue.map((item) => item.id)).toEqual(['t5', 't2']);
  });
});
