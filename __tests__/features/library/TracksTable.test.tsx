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
vi.mock('@/lib/hooks/usePlaylists', () => ({
  usePlaylists: () => ({ playlists: [], isLoading: false }),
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
  vi.mocked(useQuery).mockImplementation(((query: never) =>
    getFunctionName(query) === 'tracks:listLibrary'
      ? {
          tracks: page,
          total: 25,
          filteredTotal: 25,
          pageIndex: 0,
          pageCount: 3,
        }
      : { total: 3, ready: 3, minutesLeft: 0 }) as typeof useQuery);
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
