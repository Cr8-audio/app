import { X } from 'lucide-react';
import { PlayerVideo } from '@/lib/components/public/PlayerVideo';
import { usePlayerStore } from '@/lib/stores';
import { useIsVideoDocked } from '@/lib/player/videoDock';
import { cn } from '@/lib/utils/tailwind';

/**
 * The in-app YouTube player. YouTube's policies don't allow playing from a
 * hidden player, so the video shows whenever a track is loaded, and closing
 * it stops playback. It stays mounted (just invisible) with nothing loaded,
 * so the player isn't rebuilt on every play.
 *
 * It never sits over the page. On desktop it docks at the foot of the
 * sidebar, which keeps that space free (VIDEO_DOCK_RESERVE.sidebar); on
 * mobile it floats above the navigation and the page pads its end so every
 * row can scroll clear of it (VIDEO_DOCK_RESERVE.page). One element serves
 * both, so crossing the breakpoint doesn't rebuild the player.
 */
export function PlayerVideoDock() {
  const isVisible = useIsVideoDocked();
  const clearQueue = usePlayerStore((state) => state.clearQueue);

  return (
    <div
      aria-hidden={!isVisible}
      data-testid="player-video-dock"
      className={cn(
        // Mobile: clear the nav, which sits between the page and the player.
        'pointer-events-none absolute bottom-full right-3 mb-[5.1rem]',
        // Desktop: the width of the sidebar, inside its padding.
        'md:left-0 md:right-auto md:mb-0 md:w-[15.5rem] md:p-4',
        'transition-[opacity,transform] duration-200 ease-out',
        isVisible
          ? 'translate-y-0 opacity-100'
          : 'invisible translate-y-2 opacity-0',
      )}
    >
      <div
        className={cn(
          'relative overflow-hidden rounded-xl bg-black ring-1 ring-white/10',
          'shadow-[0_18px_50px_rgba(0,0,0,0.35)] md:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)]',
          isVisible && 'pointer-events-auto',
        )}
      >
        <PlayerVideo
          showVideo
          cover={null}
          className="h-[200px] w-[200px] md:w-full"
        />
        <button
          type="button"
          onClick={clearQueue}
          tabIndex={isVisible ? undefined : -1}
          aria-label="Stop and close the video"
          title="Stop and close"
          className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white/85 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
