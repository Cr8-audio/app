/**
 * Custom hook to manage playlists using Convex
 * This hook replaces the old Zustand store that used REST APIs
 */

import { useQuery, useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { Id } from '@/convex/_generated/dataModel';
import type {
  PlaylistPlayMode,
  PlaylistVisibility,
} from '@/convex/lib/playlistSharing';

export function usePlaylists() {
  // Get playlists from Convex
  const playlistsData = useQuery(api.playlists.getUserPlaylists);

  // Mutations
  const createPlaylistMutation = useMutation(api.playlists.createPlaylist);
  const deletePlaylistMutation = useMutation(api.playlists.deletePlaylist);
  const updatePlaylistMutation = useMutation(api.playlists.updatePlaylist);
  const setVisibilityMutation = useMutation(
    api.playlists.setPlaylistVisibility,
  );
  const resetLinkMutation = useMutation(api.playlists.resetPlaylistLink);
  const addTrackMutation = useMutation(api.playlists.addTrackToPlaylist);
  const addTracksMutation = useMutation(api.playlists.addTracksToPlaylist);
  const createWithTracksMutation = useMutation(
    api.playlists.createPlaylistWithTracks,
  );
  const removeTrackMutation = useMutation(
    api.playlists.removeTrackFromPlaylist,
  );
  // Moving a track up or down shows at once; the server's answer follows.
  const reorderTracksMutation = useMutation(
    api.playlists.reorderPlaylistTracks,
  ).withOptimisticUpdate((localStore, { playlistId, trackIds }) => {
    const current = localStore.getQuery(api.playlists.getUserPlaylists, {});
    if (current === undefined) return;
    localStore.setQuery(
      api.playlists.getUserPlaylists,
      {},
      current.map((playlist) => {
        if (playlist._id !== playlistId) return playlist;
        const byId = new Map(
          playlist.tracks.map((track) => [track._id, track]),
        );
        const tracks = trackIds.flatMap((trackId) => {
          const track = byId.get(trackId);
          return track ? [track] : [];
        });
        // The server rejects an order that isn't every track once; so does this.
        return tracks.length === playlist.tracks.length
          ? { ...playlist, tracks }
          : playlist;
      }),
    );
  });

  const isLoading = playlistsData === undefined;
  type PlaylistForUi = Exclude<typeof playlistsData, undefined>[number] & {
    name?: string;
  };
  const playlists = useMemo(
    () => (playlistsData || []) as PlaylistForUi[],
    [playlistsData],
  );

  const createPlaylist = useCallback(
    async (title: string, description?: string) => {
      try {
        const { playlistId } = await createPlaylistMutation({
          title,
          description,
        });
        toast.success(`Created playlist "${title}"`);
        return playlistId;
      } catch (error) {
        console.error('Error creating playlist:', error);
        toast.error('Failed to create playlist');
        throw error;
      }
    },
    [createPlaylistMutation],
  );

  const deletePlaylist = useCallback(
    async (playlistId: Id<'playlists'>) => {
      try {
        await deletePlaylistMutation({ playlistId });
        toast.success('Playlist deleted');
      } catch (error) {
        console.error('Error deleting playlist:', error);
        toast.error('Failed to delete playlist');
        throw error;
      }
    },
    [deletePlaylistMutation],
  );

  const updatePlaylist = useCallback(
    async (
      playlistId: Id<'playlists'> | string,
      updates: {
        title?: string;
        description?: string;
        play_mode?: PlaylistPlayMode;
      },
    ) => {
      try {
        await updatePlaylistMutation({
          playlistId: playlistId as Id<'playlists'>,
          ...updates,
        });
        toast.success('Playlist updated');
      } catch (error) {
        console.error('Error updating playlist:', error);
        toast.error('Failed to update playlist');
        throw error;
      }
    },
    [updatePlaylistMutation],
  );

  const setPlaylistVisibility = useCallback(
    async (
      playlistId: Id<'playlists'> | string,
      visibility: PlaylistVisibility,
    ) => {
      try {
        return await setVisibilityMutation({
          playlistId: playlistId as Id<'playlists'>,
          visibility,
        });
      } catch (error) {
        console.error('Error changing playlist visibility:', error);
        toast.error(
          error instanceof Error && error.message.includes('Favorites')
            ? 'Favorites stay private'
            : 'Failed to change who can listen',
        );
        throw error;
      }
    },
    [setVisibilityMutation],
  );

  const resetPlaylistLink = useCallback(
    async (playlistId: Id<'playlists'> | string) => {
      try {
        const result = await resetLinkMutation({
          playlistId: playlistId as Id<'playlists'>,
        });
        toast.success('New link created. The old link no longer works.');
        return result;
      } catch (error) {
        console.error('Error resetting playlist link:', error);
        toast.error('Failed to reset the link');
        throw error;
      }
    },
    [resetLinkMutation],
  );

  const addTrackToPlaylist = useCallback(
    async (
      playlistId: Id<'playlists'> | string,
      trackId: Id<'tracks'> | string,
    ) => {
      try {
        // Cast to the correct types - Convex will handle validation
        await addTrackMutation({
          playlistId: playlistId as Id<'playlists'>,
          trackId: trackId as Id<'tracks'>,
        });
        toast.success('Track added to playlist');
      } catch (error) {
        console.error('Error adding track to playlist:', error);
        toast.error('Failed to add track');
        throw error;
      }
    },
    [addTrackMutation],
  );

  /** Add tracks to the end of a playlist in this order; repeats are skipped. */
  const addTracksToPlaylist = useCallback(
    async (playlistId: Id<'playlists'> | string, trackIds: string[]) => {
      try {
        const { added, skipped } = await addTracksMutation({
          playlistId: playlistId as Id<'playlists'>,
          trackIds: trackIds as Id<'tracks'>[],
        });
        const what = `${added} ${added === 1 ? 'track' : 'tracks'}`;
        toast.success(
          skipped
            ? `Added ${what}; ${skipped} already there`
            : `Added ${what} to playlist`,
        );
        return { added, skipped };
      } catch (error) {
        console.error('Error adding tracks to playlist:', error);
        toast.error('Failed to add tracks');
        throw error;
      }
    },
    [addTracksMutation],
  );

  /** Create a playlist holding these tracks, in this order. */
  const createPlaylistWithTracks = useCallback(
    async (title: string, trackIds: string[]) => {
      try {
        const { playlistId, trackCount } = await createWithTracksMutation({
          title,
          trackIds: trackIds as Id<'tracks'>[],
        });
        toast.success(
          `Created “${title.trim()}” with ${trackCount} ${trackCount === 1 ? 'track' : 'tracks'}`,
        );
        return playlistId;
      } catch (error) {
        console.error('Error creating playlist:', error);
        toast.error('Failed to create playlist');
        throw error;
      }
    },
    [createWithTracksMutation],
  );

  const removeTrackFromPlaylist = useCallback(
    async (
      playlistId: Id<'playlists'> | string,
      trackId: Id<'tracks'> | string,
    ) => {
      try {
        await removeTrackMutation({
          playlistId: playlistId as Id<'playlists'>,
          trackId: trackId as Id<'tracks'>,
        });
        toast.success('Track removed from playlist');
      } catch (error) {
        console.error('Error removing track:', error);
        toast.error('Failed to remove track');
        throw error;
      }
    },
    [removeTrackMutation],
  );

  const reorderPlaylistTracks = useCallback(
    async (playlistId: Id<'playlists'>, trackIds: Id<'tracks'>[]) => {
      try {
        // No toast on success: the row moving is the confirmation.
        await reorderTracksMutation({ playlistId, trackIds });
      } catch (error) {
        console.error('Error reordering playlist:', error);
        toast.error('Failed to reorder playlist');
        throw error;
      }
    },
    [reorderTracksMutation],
  );

  // For backward compatibility - returns empty array without showing error
  const fetchPlaylists = useCallback(async () => {
    // No-op - Convex handles this reactively
    return playlists;
  }, [playlists]);

  return {
    playlists,
    isLoading,
    fetchPlaylists,
    createPlaylist,
    deletePlaylist,
    updatePlaylist,
    setPlaylistVisibility,
    resetPlaylistLink,
    addTrackToPlaylist,
    addTracksToPlaylist,
    createPlaylistWithTracks,
    removeTrackFromPlaylist,
    reorderPlaylistTracks,
  };
}
