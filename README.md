# Crate

Crate helps DJs work with the records they own. You sign in with Discogs,
Crate syncs your collection, and from there you can search it, play tracks
through YouTube, and build playlists you can share with a public link.

Live at [cr8.audio](https://cr8.audio).

Crate has an [MCP server](docs/mcp.md), so you can search your collection
and build playlists from any MCP client (Claude Code, Codex, Claude Desktop,
…). The app has no built-in assistant: the client is the chat, and it runs on
the user's own model subscription.

## Stack

| Layer   | What                                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------------ |
| App     | React 18, [TanStack Start](https://tanstack.com/start) and Router (file routes in `app/`), Tailwind CSS 4, Zustand |
| Backend | [Convex](https://convex.dev): database, queries and mutations, [Convex Auth](https://labs.convex.dev/auth)         |
| Hosting | Cloudflare Workers, built with `@cloudflare/vite-plugin`                                                           |
| Discogs | [`@cr8.audio/discogs-sdk`](https://github.com/Cr8-audio/discogs-sdk)                                               |

## Getting started

You need Node 22+, pnpm 9+ and a Convex account.

```bash
pnpm install
pnpm dev
```

`pnpm dev` runs Vite on [localhost:1995](http://localhost:1995) and
`convex dev` side by side. The first run asks you to create or pick a Convex
dev deployment and writes its URL to `.env.local`.

On a new Convex deployment, generate the auth keys once:

```bash
npx @convex-dev/auth
```

Then set the variables below.

## Environment variables

| Variable                                          | Where                               | Used for                                                                   |
| ------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------- |
| `DISCOGS_CONSUMER_KEY`, `DISCOGS_CONSUMER_SECRET` | Convex deployment                   | Discogs sign-in, collection sync and search                                |
| `JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL`             | Convex deployment                   | Convex Auth (set by `npx @convex-dev/auth`)                                |
| `YOUTUBE_API_KEY`                                 | Worker secret (`.dev.vars` locally) | `/api/external/youtube/*` track lookup                                     |
| `YOUTUBE_API_KEY`                                 | Convex deployment                   | Matching audio for shared playlists (`convex/playlistAudio.ts`)            |
| `VITE_CONVEX_URL`                                 | Build (`.env.local` locally)        | The Convex deployment the app talks to                                     |
| `VITE_BASE_URL`                                   | Build, optional                     | Base URL for the YouTube API routes (defaults to `http://localhost:1995`)  |
| `CRATE_SITE_URL`                                  | Convex deployment, optional         | Origin of links the MCP server hands out (defaults to `https://cr8.audio`) |
| `CONVEX_SITE_URL`                                 | Worker variable, optional           | Where `/api/mcp` forwards, if not `VITE_CONVEX_URL` on `.convex.site`      |

Set Convex variables with `npx convex env set NAME value` or in the Convex
dashboard. The Discogs secret only lives on Convex, never in the browser
bundle.

Discogs sign-in only redirects back to known origins: `cr8.audio`,
`www.cr8.audio`, `localhost:1995`, `pr-<n>.cr8.audio` and the `crate-app`
Workers on `workers.dev`. See `convex/lib/discogsOAuth.ts`.

## Sharing playlists

A playlist is private, unlisted (anyone with the link or embed) or public
(also listed on `/listen/<username>`). Shared playlists live at
`/p/<share_id>`, and `/embed/<share_id>` is a compact player for other sites.
Only `/embed/*` may be framed by other origins (`start.ts`).

When a playlist is shared, `convex/playlistAudio.ts` matches each track to a
YouTube video on the server and saves it, so listeners never spend YouTube
search quota from their browsers. Without `YOUTUBE_API_KEY` on Convex, shared
tracks with a stored video still play and the rest are skipped.

## MCP server

`https://cr8.audio/api/mcp` is a Streamable HTTP MCP endpoint (a Convex HTTP
action behind a Worker proxy). Each user creates personal access tokens in
**Settings → Connections → AI clients**; tools search their library, build
and reorder playlists, share them and return `/embed/<id>` URLs. Setup for
Claude Code, Codex and Claude Desktop, the tool list and the `curate_set`
workflow are in [docs/mcp.md](docs/mcp.md).

## Scripts

| Command                                                               | What it does                                     |
| --------------------------------------------------------------------- | ------------------------------------------------ |
| `pnpm dev`                                                            | App and Convex in watch mode                     |
| `pnpm build`                                                          | Production build into `dist/`                    |
| `pnpm test`                                                           | Vitest                                           |
| `pnpm format:check`, `pnpm lint:warn`, `pnpm type-check`, `pnpm test` | What CI runs on every PR                         |
| `pnpm pre-pr`                                                         | Format check, lint and tests before opening a PR |

## Project layout

```text
app/          routes (TanStack file routes); app/api/ holds server routes
convex/       backend: schema, auth, Discogs, playlists, MCP server
lib/          components, hooks, stores (player), API clients
docs/         guides (MCP server)
__tests__/    Vitest suites (convex, features, hooks)
.github/      CI and deploy workflows
```

## Deployments

| Target     | Trigger            | URL                                                                     |
| ---------- | ------------------ | ----------------------------------------------------------------------- |
| Production | Push to `main`     | [cr8.audio](https://cr8.audio) and `www`                                |
| PR preview | Every push to a PR | `https://pr-<number>.cr8.audio`, deleted when the PR closes             |
| Staging    | Push to `stage`    | `crate-app` on `workers.dev` (still on the previous Cloudflare account) |

Production and previews deploy to the cr8.audio Cloudflare account with the
`CLOUDFLARE_PRODUCTION_API_TOKEN` secret. The preview bot comments on the PR
with its link.

A push to `main` deploys Convex first (`convex deploy` with the
`CONVEX_DEPLOY_KEY` secret), then builds the frontend against it and ships
the Worker. PR previews and staging only build the frontend.

Migrations don't run on deploy. If a change adds one in
`convex/migrations.ts`, run it once after it reaches production, for example:

```bash
npx convex run --prod migrations:run '{"fn": "migrations:backfillPlaylistVisibility"}'
```

Production, staging and previews all use the Convex deployment in the
`VITE_CONVEX_URL` secret, so previews read and write production data.

## Copying Convex data between deployments

To copy data from another deployment (for example a teammate's dev data)
into yours:

1. In the source deployment's [Convex dashboard](https://dashboard.convex.dev),
   open **Settings → URL & Deploy Key** and generate a development deploy key.
2. Save it to `.env.source`, which is gitignored:

   ```bash
   echo "CONVEX_DEPLOY_KEY=dev:source-deployment-name|YOUR_FULL_TOKEN" > .env.source
   ```

3. Export, then import:

   | Command                      | What it does                                   |
   | ---------------------------- | ---------------------------------------------- |
   | `pnpm convex:export:from`    | Downloads the source data to `convex-data.zip` |
   | `pnpm convex:import`         | Imports it, appending to existing data         |
   | `pnpm convex:import:replace` | Imports it, replacing all existing data        |
