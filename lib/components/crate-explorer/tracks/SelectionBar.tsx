import { createPortal } from 'react-dom';
import { Image } from '@unpic/react';
import {
  ChevronUp,
  Disc3,
  ListPlus,
  Play,
  Plus,
  ListMusic,
  X,
} from 'lucide-react';
import { Button } from '@/lib/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/lib/components/ui/dialog';
import { CrateTrack } from '@/lib/types';
import { useIsVideoDocked } from '@/lib/player/videoDock';
import { cn } from '@/lib/utils/tailwind';

/** Keep track dialogs clear of the mobile video, navigation and transport. */
export function TrackDialogContent({
  children,
}: {
  children: React.ReactNode;
}) {
  const docked = useIsVideoDocked();
  const dialogClass = cn(
    'max-h-[85dvh] grid-cols-1 overflow-y-auto sm:max-w-md',
    docked &&
      'max-md:top-4 max-md:translate-y-0 max-md:max-h-[calc(100dvh-27rem)]',
  );
  return (
    <DialogContent aria-describedby={undefined} className={dialogClass}>
      {children}
    </DialogContent>
  );
}

function Cover({ track }: { track: CrateTrack }) {
  return (
    <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-muted-foreground ring-2 ring-card">
      {track.artwork ? (
        <Image
          src={track.artwork}
          alt=""
          width={32}
          height={32}
          className="size-full object-cover"
        />
      ) : (
        <Disc3 className="size-4" />
      )}
    </span>
  );
}

export function SelectionBar({
  tracks,
  onRemove,
  onPlay,
  onQueue,
  onAddToPlaylist,
  onNewPlaylist,
  onClear,
}: {
  tracks: CrateTrack[];
  onRemove: (track: CrateTrack) => void;
  onPlay: () => void;
  onQueue: () => void;
  onAddToPlaylist: () => void;
  onNewPlaylist: () => void;
  onClear: () => void;
}) {
  if (!tracks.length) return null;
  const bar = (
    <div className="border-t border-border bg-card">
      <div
        role="group"
        aria-label="Selected tracks"
        className="mx-auto flex max-w-7xl items-center gap-1 px-4 py-2 sm:px-6 lg:px-8"
      >
        <Dialog>
          <DialogTrigger asChild>
            <Button
              variant="ghost"
              className="mr-auto min-w-0 gap-1 px-0 text-foreground sm:gap-2 sm:px-2"
              title="Review playlist order"
            >
              <span className="mr-1 hidden -space-x-3 sm:flex">
                {tracks.slice(0, 3).map((track) => (
                  <Cover key={track.id} track={track} />
                ))}
              </span>
              <span
                aria-live="polite"
                className="tabular-nums text-xs sm:text-sm"
              >
                {tracks.length} picked
              </span>
              <ChevronUp className="size-4" />
            </Button>
          </DialogTrigger>
          <TrackDialogContent>
            <DialogHeader className="pr-8 text-left">
              <DialogTitle>Playlist order</DialogTitle>
            </DialogHeader>
            <ol className="divide-y divide-border/60">
              {tracks.map((track, index) => (
                <li key={track.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-5 text-right text-xs tabular-nums text-muted-foreground">
                    {index + 1}
                  </span>
                  <Cover track={track} />
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="truncate font-semibold">{track.title}</p>
                    <p className="truncate text-muted-foreground">
                      {track.artist}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${track.title} from picks`}
                    onClick={() => onRemove(track)}
                  >
                    <X className="size-4" />
                  </Button>
                </li>
              ))}
            </ol>
          </TrackDialogContent>
        </Dialog>
        <Button
          aria-label="New playlist"
          title="New playlist"
          className="w-10 px-0 lg:w-auto lg:px-4"
          onClick={onNewPlaylist}
        >
          <Plus className="size-4" />
          <span className="hidden lg:inline">New playlist</span>
        </Button>
        <Button
          aria-label="Add to playlist"
          title="Add to playlist"
          variant="outline"
          className="w-10 px-0 lg:w-auto lg:px-4"
          onClick={onAddToPlaylist}
        >
          <ListMusic className="size-4" />
          <span className="hidden lg:inline">Add to playlist</span>
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={onPlay}
          title="Play picks"
          aria-label="Play picked tracks"
        >
          <Play className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={onQueue}
          title="Queue picks"
          aria-label="Queue picked tracks"
        >
          <ListPlus className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={onClear}
          title="Clear picks"
          aria-label="Clear picked tracks"
        >
          <X className="size-4" />
        </Button>
      </div>
    </div>
  );
  // The slot lives in AppLayout, outside the scrolling rows (see there).
  const slot =
    typeof document === 'undefined'
      ? null
      : document.getElementById('track-selection');
  return slot ? createPortal(bar, slot) : bar;
}
