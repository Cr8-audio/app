/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_BASE_URL: string;
  readonly VITE_CONVEX_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'cloudflare:workers' {
  export const env: {
    readonly ENVIRONMENT?: string;
    readonly YOUTUBE_API_KEY?: string;
    // The Convex HTTP actions origin, if it isn't VITE_CONVEX_URL's
    // `.convex.cloud` host with `.convex.site` (app/api/mcp.ts).
    readonly CONVEX_SITE_URL?: string;
    // Per-client allowances for the YouTube routes (wrangler.toml).
    readonly YOUTUBE_SEARCH_LIMITER?: import('./lib/security/rateLimit').RateLimiter;
    readonly YOUTUBE_LOOKUP_LIMITER?: import('./lib/security/rateLimit').RateLimiter;
  };
}
