import { ListPlus, Play, Plus, PlusCircle, X } from 'lucide-react';
import { Button } from '@/lib/components/ui/button';

/**
 * What to do with the tracks picked in the library. It floats at the foot
 * of the scrolling page, so it stays in reach while paging and filtering.
 */
export function SelectionBar({
  count,
  onPlay,
  onQueue,
  onAddToPlaylist,
  onNewPlaylist,
  onClear,
}: {
  count: number;
  onPlay: () => void;
  onQueue: () => void;
  onAddToPlaylist: () => void;
  onNewPlaylist: () => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  return (
    <div className="pointer-events-none sticky bottom-3 z-30 flex justify-center">
      <div
        role="toolbar"
        aria-label="Selected tracks"
        className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-border/70 bg-card/95 p-1.5 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.35)] backdrop-blur-xl"
      >
        <span className="whitespace-nowrap px-3 text-sm font-semibold tabular-nums text-foreground">
          {count} picked
        </span>
        <Button
          size="sm"
          className="shrink-0 rounded-full"
          onClick={onNewPlaylist}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          New playlist
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0 rounded-full"
          onClick={onAddToPlaylist}
        >
          <PlusCircle className="mr-1.5 h-4 w-4" />
          <span className="hidden sm:inline">Add to playlist</span>
          <span className="sm:hidden">Add</span>
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0 rounded-full"
          onClick={onPlay}
          title="Play picks"
          aria-label="Play picked tracks"
        >
          <Play className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0 rounded-full"
          onClick={onQueue}
          title="Queue picks"
          aria-label="Queue picked tracks"
        >
          <ListPlus className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-9 w-9 shrink-0 rounded-full text-muted-foreground"
          onClick={onClear}
          title="Clear picks"
          aria-label="Clear picked tracks"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
