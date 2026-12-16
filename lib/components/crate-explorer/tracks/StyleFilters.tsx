import { useState } from 'react';
import { Heart, X } from 'lucide-react';
import { cn } from '@/lib/utils/tailwind';

export interface StyleCount {
  name: string;
  count: number;
}

const chip =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30';
const chipIdle =
  'border-border/70 bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground';
const chipActive = 'border-primary bg-primary text-primary-foreground';

/** Styles shown before "more", so the chips stay one or two lines. */
const COLLAPSED_COUNT = 6;

/**
 * One-tap filters over the library: Favorites and the styles it's deepest
 * in. A style can also come from a tag on a row, so the active one always
 * shows, even when it isn't among the top styles.
 */
export function StyleFilters({
  styles,
  favoriteCount,
  style,
  favoritesOnly,
  onStyleChange,
  onFavoritesOnlyChange,
}: {
  styles: StyleCount[];
  favoriteCount: number;
  style: string | null;
  favoritesOnly: boolean;
  onStyleChange: (style: string | null) => void;
  onFavoritesOnlyChange: (favoritesOnly: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const top = expanded ? styles : styles.slice(0, COLLAPSED_COUNT);

  const shown: { name: string; count: number | null }[] =
    style && !top.some((item) => item.name === style)
      ? [
          {
            name: style,
            count: styles.find((item) => item.name === style)?.count ?? null,
          },
          ...top,
        ]
      : top;

  const hiddenCount = expanded
    ? 0
    : styles.filter((item) => !shown.some((chip) => chip.name === item.name))
        .length;
  return (
    <div
      role="group"
      aria-label="Filter by style"
      className={cn(
        'flex gap-1.5 p-1 -m-1',
        expanded
          ? 'max-h-52 flex-wrap overflow-y-auto'
          : 'overflow-x-auto [scrollbar-width:none] sm:flex-wrap sm:overflow-visible',
      )}
    >
      <button
        type="button"
        aria-pressed={favoritesOnly}
        onClick={() => onFavoritesOnlyChange(!favoritesOnly)}
        className={cn(chip, favoritesOnly ? chipActive : chipIdle)}
      >
        <Heart className={cn('h-3.5 w-3.5', favoritesOnly && 'fill-current')} />
        Favorites
        <span className="tabular-nums opacity-70">{favoriteCount}</span>
      </button>
      {shown.map((item) => {
        const isActive = item.name === style;
        return (
          <button
            key={item.name}
            type="button"
            aria-pressed={isActive}
            onClick={() => {
              onStyleChange(isActive ? null : item.name);
              setExpanded(false);
            }}
            className={cn(chip, isActive ? chipActive : chipIdle)}
          >
            {item.name}
            {item.count !== null && (
              <span className="tabular-nums opacity-70">{item.count}</span>
            )}
            {isActive && <X className="-mr-1 h-3.5 w-3.5" />}
          </button>
        );
      })}
      {(hiddenCount > 0 || expanded) && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className={cn(chip, 'border-dashed', chipIdle)}
        >
          {expanded ? 'Fewer styles' : `+${hiddenCount} more`}
        </button>
      )}
    </div>
  );
}

/** A row's styles as tags that filter the library to that style. */
export function StyleTags({
  styles,
  genres,
  activeStyle,
  onSelect,
  max = 2,
}: {
  styles: string | null;
  genres: string | null;
  activeStyle: string | null;
  onSelect: (style: string) => void;
  max?: number;
}) {
  const values = (styles ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const genreText = (genres ?? '').split(',').join(', ');
  if (values.length === 0) {
    return (
      <span className="block truncate text-xs text-muted-foreground">
        {genreText || '—'}
      </span>
    );
  }
  const hidden = values.slice(max);
  return (
    <div
      className="flex min-w-0 items-center gap-1"
      title={[genreText, values.join(', ')].filter(Boolean).join(' · ')}
    >
      {values.slice(0, max).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => onSelect(value)}
          aria-label={`Show only ${value}`}
          className={cn(
            'min-w-0 shrink truncate rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
            value === activeStyle
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:bg-primary/10 hover:text-primary',
          )}
        >
          {value}
        </button>
      ))}
      {hidden.length > 0 && (
        <span className="shrink-0 text-[11px] text-muted-foreground">
          +{hidden.length}
        </span>
      )}
    </div>
  );
}
