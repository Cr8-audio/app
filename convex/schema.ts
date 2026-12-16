import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { authTables } from '@convex-dev/auth/server';

export default defineSchema({
  ...authTables,

  // Extend the users table from authTables with custom fields
  users: defineTable({
    // Email fields from Convex Auth
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    // Custom fields for Crate
    username: v.optional(v.string()),
    displayName: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    // Onboarding tracking
    onboardingComplete: v.optional(v.boolean()),
    onboardingStep: v.optional(
      v.union(
        v.literal('username'),
        v.literal('connections'),
        v.literal('complete'),
      ),
    ),
    // Legacy Supabase user ID - used to link to migrated data
    supabaseUserId: v.optional(v.string()),
  })
    .index('by_username', ['username'])
    .index('by_email', ['email'])
    .index('by_supabase_id', ['supabaseUserId']),

  // Music service connections (for Discogs, Spotify, etc.)
  user_music_connections: defineTable({
    userId: v.id('users'),
    provider: v.string(), // 'discogs' | 'spotify' etc
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    providerUserId: v.string(),
    providerUsername: v.optional(v.string()),
    providerData: v.optional(v.any()), // Store additional provider-specific data
    // OAuth 1.0a (Discogs) signs every call with the token *and* its secret.
    // Server-only: never return this (or accessToken) from a public query.
    accessTokenSecret: v.optional(v.string()),
    syncStatus: v.optional(
      v.union(v.literal('syncing'), v.literal('done'), v.literal('error')),
    ),
    syncError: v.optional(v.string()),
    lastSyncedAt: v.optional(v.number()),
    releaseCount: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_user_provider', ['userId', 'provider'])
    .index('by_provider_user', ['provider', 'providerUserId']),

  // Discogs OAuth request tokens between the click and the callback.
  // Connecting from settings sets userId; signing in sets nonceHash instead,
  // binding the request to the browser that started it.
  discogs_oauth_requests: defineTable({
    userId: v.optional(v.id('users')),
    nonceHash: v.optional(v.string()),
    requestToken: v.string(),
    requestTokenSecret: v.string(),
    createdAt: v.number(),
  })
    .index('by_request_token', ['requestToken'])
    .index('by_user', ['userId']),

  discogs_releases: defineTable({
    discogs_release_id: v.union(v.string(), v.number()), // Can be either
    discogs_release_data: v.optional(v.any()),
    basic_release_data: v.optional(v.any()),
    uploaded_at: v.optional(v.string()),
    // When its tracklist was imported into `tracks` (see releaseTracks.ts),
    // even if it had no playable tracks, so it isn't fetched again.
    tracklist_checked_at: v.optional(v.number()),
  }).index('by_discogs_id', ['discogs_release_id']),

  playlists: defineTable({
    id: v.string(),
    user_id: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    cover_image_url: v.optional(v.string()),
    created_at: v.optional(v.string()),
    updated_at: v.optional(v.string()),
    // Legacy sharing flag; `visibility` replaces it (see lib/playlistSharing).
    is_public: v.optional(v.union(v.boolean(), v.string())), // Handle "t"/"f" strings
    is_favorites: v.optional(v.union(v.boolean(), v.string())), // Handle "t"/"f" strings
    visibility: v.optional(
      v.union(v.literal('private'), v.literal('unlisted'), v.literal('public')),
    ),
    // The ID in /p/<share_id> and /embed/<share_id>. Resetting the link
    // replaces it, so old links stop working.
    share_id: v.optional(v.string()),
    play_mode: v.optional(v.union(v.literal('in_order'), v.literal('shuffle'))),
  })
    .index('by_old_id', ['id'])
    .index('by_user', ['user_id'])
    .index('by_share_id', ['share_id']),

  tracks: defineTable({
    id: v.string(),
    discogs_release_id: v.union(v.string(), v.number()), // Can be either
    youtube_video_id: v.optional(v.string()),
    // When the server last checked youtube_video_id against this track, or
    // searched and found nothing. Unset means nobody has verified it.
    youtube_checked_at: v.optional(v.number()),
    title: v.string(),
    artist: v.string(),
    extra_artists: v.optional(v.string()),
    position: v.string(),
    duration: v.string(),
    genres: v.optional(v.string()),
    styles: v.optional(v.string()),
    artwork: v.optional(v.string()),
    created_at: v.optional(v.string()),
  })
    .index('by_old_id', ['id'])
    .index('by_discogs_release', ['discogs_release_id'])
    .index('by_discogs_and_position', ['discogs_release_id', 'position']),

  playlist_tracks: defineTable({
    id: v.string(), // Keep old UUID for reference
    playlist_id: v.id('playlists'), // Points to playlist's _id
    track_id: v.id('tracks'), // Points to track's _id
    position: v.number(),
    created_at: v.optional(v.string()),
  })
    .index('by_playlist_position', ['playlist_id', 'position'])
    .index('by_playlist_track', ['playlist_id', 'track_id']),

  track_analysis: defineTable({
    id: v.string(),
    track_id: v.id('tracks'), // Points to track's _id
    analysis: v.any(),
    bpm: v.optional(v.number()),
    created_at: v.optional(v.string()),
  }),

  user_discogs_profile: defineTable({
    username: v.string(),
    user_id: v.string(),
  })
    .index('by_username', ['username'])
    .index('by_user', ['user_id']),

  user_releases: defineTable({
    user_id: v.string(),
    discogs_release_id: v.union(v.string(), v.number()), // Can be either
  })
    .index('by_user', ['user_id'])
    .index('by_discogs_release', ['discogs_release_id'])
    .index('by_user_and_release', ['user_id', 'discogs_release_id']),

  // Personal access tokens for the MCP server (convex/mcpHttp.ts). Only the
  // SHA-256 of a token is stored; the token itself is shown once, at creation.
  mcp_tokens: defineTable({
    userId: v.id('users'),
    name: v.string(),
    tokenHash: v.string(),
    // The first characters of the token, so people can tell tokens apart.
    prefix: v.string(),
    scope: v.union(v.literal('read'), v.literal('write')),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    // Fixed-window request counter for rate limiting.
    windowStart: v.optional(v.number()),
    windowCount: v.optional(v.number()),
  })
    .index('by_token_hash', ['tokenHash'])
    .index('by_user', ['userId']),

  waitlist: defineTable({
    email: v.string(),
    user_type: v.string(),
  }).index('by_email', ['email']),
});
