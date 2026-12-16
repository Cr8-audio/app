/**
 * The MCP JSON-RPC layer for a stateless Streamable HTTP server: every POST
 * carries one message and gets one JSON answer, so there are no sessions or
 * server-sent events to keep. Pure (the tool runner is passed in), so the
 * protocol can be tested without Convex.
 *
 * Spec: https://modelcontextprotocol.io/specification
 */
import { findPrompt, listPrompts } from './prompts';
import { InputError, parseArguments, type Field } from './schema';
import {
  findTool,
  listTools,
  toolInputs,
  type TokenScope,
  type ToolName,
} from './tools';

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
] as const;
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export const SERVER_INFO = {
  name: 'crate',
  title: 'Crate',
  version: '1.0.0',
  websiteUrl: 'https://cr8.audio',
};

export const SERVER_INSTRUCTIONS =
  "Crate is the user's record collection (synced from Discogs) and their playlists. " +
  'Start with list_library_stats, find tracks with search_tracks, and build playlists with create_playlist and update_playlist_tracks. ' +
  'Only use track and playlist IDs returned by these tools. ' +
  'A playlist must be unlisted or public before get_playlist_embed returns an embed URL.';

export const JSON_RPC = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

type JsonRpcId = string | number;

export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
  | {
      jsonrpc: '2.0';
      id: JsonRpcId | null;
      error: { code: number; message: string };
    };

/** An error the tool reports to the model, e.g. "Playlist not found". */
export class ToolError extends Error {}

export interface McpContext {
  scope: TokenScope;
  callTool(name: ToolName, input: unknown): Promise<unknown>;
}

function errorResponse(
  id: JsonRpcId | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toolErrorResult(message: string) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/** Structured results go out as JSON text too, for clients that only read text. */
function toolResult(value: unknown) {
  const structured = isRecord(value) ? value : { result: value };
  return {
    content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  };
}

export function negotiateProtocolVersion(requested: unknown): string {
  return typeof requested === 'string' &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ? requested
    : LATEST_PROTOCOL_VERSION;
}

async function callTool(params: Record<string, unknown>, context: McpContext) {
  const tool = typeof params.name === 'string' ? findTool(params.name) : null;
  if (!tool) return null;

  if (tool.scope === 'write' && context.scope !== 'write') {
    return toolErrorResult(
      `${tool.name} changes your playlists, but this token is read-only. Create a token with write access in Crate settings.`,
    );
  }

  try {
    const field: Field<unknown> = toolInputs[tool.name];
    const input = parseArguments(field, params.arguments);
    return toolResult(await context.callTool(tool.name, input));
  } catch (error) {
    if (error instanceof InputError || error instanceof ToolError) {
      return toolErrorResult(error.message);
    }
    throw error;
  }
}

/**
 * Answer one JSON-RPC message. Returns null for notifications and responses,
 * which get no reply.
 */
export async function handleMcpMessage(
  message: unknown,
  context: McpContext,
): Promise<JsonRpcResponse | null> {
  if (Array.isArray(message)) {
    return errorResponse(
      null,
      JSON_RPC.INVALID_REQUEST,
      'Batched requests are not supported',
    );
  }
  if (!isRecord(message) || message.jsonrpc !== '2.0') {
    return errorResponse(
      null,
      JSON_RPC.INVALID_REQUEST,
      'Invalid JSON-RPC message',
    );
  }

  const hasId =
    typeof message.id === 'string' || typeof message.id === 'number';
  // Notifications (no id) and client responses need no answer.
  if (!('method' in message)) return null;
  if (typeof message.method !== 'string') {
    return errorResponse(
      hasId ? (message.id as JsonRpcId) : null,
      JSON_RPC.INVALID_REQUEST,
      'Invalid JSON-RPC message',
    );
  }
  if (!hasId) return null;

  const id = message.id as JsonRpcId;
  const params = isRecord(message.params) ? message.params : {};
  const ok = (result: unknown): JsonRpcResponse => ({
    jsonrpc: '2.0',
    id,
    result,
  });

  try {
    switch (message.method) {
      case 'initialize':
        return ok({
          protocolVersion: negotiateProtocolVersion(params.protocolVersion),
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions: SERVER_INSTRUCTIONS,
        });
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: listTools() });
      case 'tools/call': {
        const result = await callTool(params, context);
        return result
          ? ok(result)
          : errorResponse(
              id,
              JSON_RPC.INVALID_PARAMS,
              `Unknown tool: ${String(params.name)}`,
            );
      }
      case 'prompts/list':
        return ok({ prompts: listPrompts() });
      case 'prompts/get': {
        const prompt =
          typeof params.name === 'string' ? findPrompt(params.name) : null;
        if (!prompt) {
          return errorResponse(
            id,
            JSON_RPC.INVALID_PARAMS,
            `Unknown prompt: ${String(params.name)}`,
          );
        }
        const args = isRecord(params.arguments)
          ? Object.fromEntries(
              Object.entries(params.arguments).filter(
                (entry): entry is [string, string] =>
                  typeof entry[1] === 'string',
              ),
            )
          : {};
        return ok({
          description: prompt.description,
          messages: [
            {
              role: 'user',
              content: { type: 'text', text: prompt.render(args) },
            },
          ],
        });
      }
      case 'resources/list':
        return ok({ resources: [] });
      case 'resources/templates/list':
        return ok({ resourceTemplates: [] });
      default:
        return errorResponse(
          id,
          JSON_RPC.METHOD_NOT_FOUND,
          `Method not found: ${message.method}`,
        );
    }
  } catch (error) {
    console.error('MCP request failed', message.method, error);
    return errorResponse(id, JSON_RPC.INTERNAL_ERROR, 'Internal error');
  }
}
