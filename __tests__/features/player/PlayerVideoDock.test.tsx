import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlayerVideoDock } from '@/lib/components/ui/player-video-dock';
import { usePlayerStore } from '@/lib/stores';
import { track } from '../../setup/player';

const dock = () => screen.getByTestId('player-video-dock');

afterEach(() => {
  usePlayerStore.getState().reset();
});

describe('the docked video', () => {
  it('stays mounted but hidden and out of the way with nothing loaded', () => {
    render(<PlayerVideoDock />);
    expect(dock()).toHaveAttribute('aria-hidden', 'true');
    expect(dock()).toHaveClass('invisible', 'pointer-events-none');
  });

  it('shows while a track is loaded, and closing it stops playback', () => {
    usePlayerStore.setState({ currentTrack: track('a'), queue: [track('a')] });
    render(<PlayerVideoDock />);
    expect(dock()).toHaveAttribute('aria-hidden', 'false');
    expect(dock()).not.toHaveClass('invisible');

    fireEvent.click(
      screen.getByRole('button', { name: 'Stop and close the video' }),
    );
    expect(usePlayerStore.getState().currentTrack).toBeNull();
    expect(usePlayerStore.getState().queue).toHaveLength(0);
  });
});
