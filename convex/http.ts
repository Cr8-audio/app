import { httpRouter } from 'convex/server';
import { auth } from './auth';
import { mcpMethodNotAllowed, mcpPost, mcpPreflight } from './mcpHttp';

const http = httpRouter();

auth.addHttpRoutes(http);

// The Crate MCP server (see mcpHttp.ts).
http.route({ path: '/mcp', method: 'POST', handler: mcpPost });
http.route({ path: '/mcp', method: 'OPTIONS', handler: mcpPreflight });
http.route({ path: '/mcp', method: 'GET', handler: mcpMethodNotAllowed });
http.route({ path: '/mcp', method: 'DELETE', handler: mcpMethodNotAllowed });

export default http;
