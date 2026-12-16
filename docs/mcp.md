# Crate MCP server

Crate's MCP server lets an AI client search your record collection and build
playlists as you. The client is the chat, running on your own model
subscription.

| What      | Value                                                                  |
| --------- | ---------------------------------------------------------------------- |
| Endpoint  | `https://cr8.audio/api/mcp`                                            |
| Transport | Streamable HTTP, stateless (one JSON answer per POST, no SSE/sessions) |
| Auth      | `Authorization: Bearer cr8_pat_…` personal access token                |
| Protocol  | `2025-11-25`, `2025-06-18`, `2025-03-26`                               |

`/api/mcp` on the app forwards to the Convex HTTP action at
`https://<deployment>.convex.site/mcp` (`convex/mcpHttp.ts`), which you can
also use directly.

## 1. Get a token

In Crate, open **Settings → Connections → AI clients**, name the token after
the client and pick an access level:

- **Read & edit playlists** (`write`): every tool.
- **Read only** (`read`): the write tools answer with an error.

The token is shown once; Crate stores only its SHA-256. Revoke it on the same
page. Without the app, mint one from the command line:

```bash
npx convex run --prod mcpTokens:issueToken \
  '{"username": "<your crate username>", "name": "Claude Code", "scope": "write"}'
```

## 2. Connect a client

Keep the token in an environment variable rather than in files you share:

```bash
export CRATE_MCP_TOKEN=cr8_pat_...
```

**Claude Code**

```bash
claude mcp add --transport http crate https://cr8.audio/api/mcp \
  --header "Authorization: Bearer $CRATE_MCP_TOKEN"
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.crate]
url = "https://cr8.audio/api/mcp"
bearer_token_env_var = "CRATE_MCP_TOKEN"
```

**Claude Desktop** (`claude_desktop_config.json`, via the
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote) stdio bridge, since
custom connectors there expect OAuth):

```json
{
  "mcpServers": {
    "crate": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://cr8.audio/api/mcp",
        "--header",
        "Authorization:${CRATE_AUTH}"
      ],
      "env": { "CRATE_AUTH": "Bearer cr8_pat_..." }
    }
  }
}
```

**MCP Inspector**: `npx @modelcontextprotocol/inspector`, transport
"Streamable HTTP", URL `https://cr8.audio/api/mcp`, header
`Authorization: Bearer cr8_pat_...`.

To check a token from a shell:

```bash
curl -s https://cr8.audio/api/mcp \
  -H "Authorization: Bearer $CRATE_MCP_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_library_stats","arguments":{"top":10}}}'
```

## Tools

| Tool                      | Access | What it does                                                                                                        |
| ------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------- |
| `list_library_stats`      | read   | Track, release, artist, favorite and playlist counts; top genres, styles, decades and artists; audio coverage       |
| `search_tracks`           | read   | Free text plus artist, exact genre/style, decade, favorites, playability, "not in playlist X"; sorted, paged (≤ 50) |
| `list_playlists`          | read   | Your playlists with track counts, visibility, share and embed URLs                                                  |
| `get_playlist`            | read   | One playlist, tracks in play order, total duration, links                                                           |
| `create_playlist`         | write  | New playlist (private unless you pass `visibility`), optionally with tracks in order                                |
| `update_playlist_tracks`  | write  | One atomic edit: `remove`, `add` (at the end or `insertAt`), then optionally the full `order`                       |
| `set_playlist_visibility` | write  | `private`, `unlisted` (link and embed) or `public` (also on your profile)                                           |
| `get_playlist_embed`      | read   | `https://cr8.audio/embed/<id>`, the share URL and ready-to-paste iframe code                                        |

Every tool runs as the token's owner:

- Tracks must be on your own records; an unknown or foreign track ID fails
  the whole call, so a playlist never half-changes.
- Other people's playlists read "Playlist not found", the same as missing
  ones.
- Favorites can't be shared.
- Inputs are closed schemas with bounds (titles ≤ 120 chars, ≤ 100 tracks per
  call, ≤ 500 per playlist, ≤ 50 search results per page). Bad input comes
  back as a tool error the model can fix, not a failed request.
- Each token gets 120 requests a minute; past that the server answers 429
  with `Retry-After`. Request bodies are capped at 64 KB.

Tools carry MCP annotations (`readOnlyHint`, `destructiveHint`,
`idempotentHint`, `openWorldHint: false`) so clients can ask before writes.

## Curating a set: the `curate_set` prompt

The server ships a `curate_set` prompt (a slash command in clients that
support prompts, e.g. `/mcp__crate__curate_set` in Claude Code). Arguments:
`vibe`, `seed_artists`, `length` (8-12), `title`, `visibility`.

It has the model dig like a DJ: read `list_library_stats`, run several
filtered `search_tracks` passes, shortlist about twice the set length, then
sequence for flow (warm open, build, peak about two-thirds in, gentle
landing; compatible tempo feel and groove between neighbours; no
back-to-back artist or record), create the playlist, and finish with the
embed.

Without prompt support, paste something like this:

> Using the Crate tools, dig through my library and build a 10-track set that
> moves from broken beat and future jazz (Dego, Kaidi Tatham and the 2000
> Black crew) through boogie into garage house, with a French deep cut or two
> (Âme Strong). Start with list_library_stats, search by style and artist
> with playableOnly, avoid repeating an artist back to back, and sequence for
> clean transitions. Save it as an unlisted playlist called "Paprika
> Selects", then give me the tracklist with a note on each transition, and the
> embed URL and iframe for paprikaf.com.

The answer ends with an iframe like:

```html
<iframe
  src="https://cr8.audio/embed/AbC123xYz789"
  title="Paprika Selects on Crate"
  width="100%"
  height="380"
  style="border:0;border-radius:16px"
  allow="autoplay; encrypted-media; picture-in-picture"
  loading="lazy"
></iframe>
```

Paste it into the site; `/embed/*` is the only path other origins may frame.
Sharing a playlist starts matching audio on the server for tracks that don't
have it yet, so give a fresh playlist a minute before checking the embed.

## Running your own deployment

- The `mcp_tokens` table is new; nothing needs migrating.
- Links point at `https://cr8.audio` unless the Convex deployment sets
  `CRATE_SITE_URL` (e.g. `npx convex env set CRATE_SITE_URL http://localhost:1995`).
- The `/api/mcp` proxy finds Convex from `VITE_CONVEX_URL`
  (`.convex.cloud` → `.convex.site`); set the Worker variable
  `CONVEX_SITE_URL` if your HTTP actions live elsewhere.

## Code

| File                         | Role                                                                |
| ---------------------------- | ------------------------------------------------------------------- |
| `convex/mcpHttp.ts`          | HTTP endpoint: auth, rate limit, size limit, CORS, dispatch         |
| `convex/mcpData.ts`          | What each tool does, as internal functions scoped to the token user |
| `convex/mcpTokens.ts`        | Create, list, revoke and verify tokens                              |
| `convex/lib/mcp/protocol.ts` | JSON-RPC and MCP methods (pure)                                     |
| `convex/lib/mcp/tools.ts`    | Tool names, descriptions, input schemas and annotations (pure)      |
| `convex/lib/mcp/prompts.ts`  | `curate_set`                                                        |
| `app/api/mcp.ts`             | `cr8.audio/api/mcp` proxy to Convex                                 |

Tests: `__tests__/convex/mcp-server.test.ts` (end to end through the HTTP
action), `__tests__/convex/mcp-protocol.test.ts` and
`__tests__/api/mcp-route.test.ts`.
