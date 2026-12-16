/**
 * MCP prompts: reusable workflows a client can offer as slash commands.
 */

export interface PromptArgument {
  name: string;
  description: string;
  required?: boolean;
}

export interface PromptDefinition {
  name: string;
  title: string;
  description: string;
  arguments: PromptArgument[];
  render(args: Record<string, string>): string;
}

const MAX_ARGUMENT_LENGTH = 500;

function clean(value: string | undefined) {
  return value?.trim().slice(0, MAX_ARGUMENT_LENGTH) || undefined;
}

export const PROMPTS: PromptDefinition[] = [
  {
    name: 'curate_set',
    title: 'Curate a set from my crate',
    description:
      'Dig through your Crate library and build a cohesive 8-12 track set with clean transitions, saved as a shareable playlist with an embed URL.',
    arguments: [
      {
        name: 'vibe',
        description:
          'The mood, styles or scene, e.g. "late-night broken beat into boogie and garage house".',
      },
      {
        name: 'seed_artists',
        description: 'Artists to build around, e.g. "Dego, Kaidi Tatham".',
      },
      {
        name: 'length',
        description: 'How many tracks (8-12, default 10).',
      },
      {
        name: 'title',
        description: 'Playlist title (you can suggest one if empty).',
      },
      {
        name: 'visibility',
        description:
          'unlisted (default: embeddable, not on your profile) or public.',
      },
    ],
    render(raw) {
      const vibe = clean(raw.vibe);
      const seeds = clean(raw.seed_artists);
      const title = clean(raw.title);
      const requested = Number.parseInt(raw.length ?? '', 10);
      const length = Number.isFinite(requested)
        ? Math.min(Math.max(requested, 8), 12)
        : 10;
      const visibility =
        raw.visibility?.trim() === 'public' ? 'public' : 'unlisted';

      return [
        `Curate a ${length}-track set from my Crate library using the Crate MCP tools.`,
        vibe
          ? `Vibe: ${vibe}.`
          : 'Pick a vibe that plays to the strengths of my collection.',
        seeds ? `Build around: ${seeds}.` : '',
        '',
        'Work like a DJ digging through their own records:',
        '1. Call list_library_stats to see which genres, styles, decades and artists the crate is deep in.',
        '2. Call search_tracks several times with style, genre, decade, artist and query filters (playableOnly: true, so every pick plays in the embed). Page with offset when a style is deep. Check favoritesOnly too: favorites are tracks I already love.',
        `3. Shortlist about ${length * 2} candidates, then choose ${length}. Only use track IDs returned by the tools; never invent IDs.`,
        '4. Sequence for flow: open warm, build energy through the middle, peak about two-thirds in, and land gently. Keep neighbours compatible in tempo feel, groove (straight, broken, swung) and era/texture; avoid back-to-back tracks by the same artist or from the same record; vary instrumental and vocal cuts.',
        `5. Call create_playlist with ${title ? `title "${title}"` : 'a short, evocative title'}, a one-line description, the trackIds in play order, and visibility "${visibility}".`,
        '6. Call get_playlist to confirm the order, then get_playlist_embed for the embed URL and iframe.',
        '',
        'Reply with: the title, a numbered tracklist (artist, title, style) with one line on each transition, the share URL, the embed URL, and the iframe code ready to paste into a website.',
      ]
        .filter((line, index, lines) => line !== '' || lines[index - 1] !== '')
        .join('\n');
    },
  },
];

export function listPrompts() {
  return PROMPTS.map(({ name, title, description, arguments: args }) => ({
    name,
    title,
    description,
    arguments: args,
  }));
}

export function findPrompt(name: string) {
  return PROMPTS.find((prompt) => prompt.name === name);
}
