import { createRouter as createTanStackRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { APP_SCROLL_ID } from './lib/components/layout/Navigation/scroll';

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    // The app shell scrolls inside <main>, not the window. Without naming it
    // here, a new page opens at the previous page's scroll offset, with its
    // header out of sight above the top bar. Back and forward still restore.
    scrollToTopSelectors: ['window', `#${APP_SCROLL_ID}`],
  });

  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
