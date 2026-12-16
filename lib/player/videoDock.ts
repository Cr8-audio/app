import { usePlayerStore } from '@/lib/stores';

/**
 * Space the docked video (lib/components/ui/player-video-dock) takes, padding
 * included, so the layout keeps it clear: the sidebar on desktop, the end of
 * the page on mobile. YouTube's policies need a visible player of at least
 * 200×200 pixels, so it can't shrink below that.
 */
export const VIDEO_DOCK_RESERVE = {
  /** Sidebar padding: the 200px video and the dock's 1rem above and below. */
  sidebar: 'pb-[calc(200px+2rem)]',
  /** Page padding on mobile: the video, its 0.75rem gap and a 0.75rem margin. */
  page: 'max-md:pb-[calc(200px+1.5rem)]',
} as const;

/** Whether a track is loaded, so the video is showing and needs its space. */
export const useIsVideoDocked = () =>
  usePlayerStore((state) => state.currentTrack !== null);
