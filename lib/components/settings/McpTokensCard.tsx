import { useState, type FormEvent } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { Bot, Check, Copy, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Button } from '@/lib/components/ui/button';
import { Input } from '@/lib/components/ui/input';
import { cn } from '@/lib/utils/tailwind';

type Scope = 'read' | 'write';

/** Where AI clients connect: this site's /api/mcp proxy. */
function mcpEndpoint() {
  const origin =
    typeof window === 'undefined'
      ? 'https://cr8.audio'
      : window.location.origin;
  return `${origin}/api/mcp`;
}

function errorMessage(error: unknown) {
  const data = (error as { data?: unknown })?.data;
  return typeof data === 'string' ? data : 'Something went wrong. Try again.';
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 rounded-full"
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error('Copy failed; select the text instead.');
        }
      }}
    >
      {copied ? (
        <Check className="mr-1.5 h-3.5 w-3.5" />
      ) : (
        <Copy className="mr-1.5 h-3.5 w-3.5" />
      )}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function Snippet({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <CopyButton value={value} label={label} />
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-xl bg-muted px-3.5 py-3 font-mono text-[11px] leading-5 text-foreground">
        {value}
      </pre>
    </div>
  );
}

/**
 * Personal access tokens for the Crate MCP server, so Claude, Codex and
 * other AI clients can search the library and build playlists as you.
 */
export function McpTokensCard() {
  const tokens = useQuery(api.mcpTokens.listTokens);
  const createToken = useAction(api.mcpTokens.createToken);
  const revokeToken = useMutation(api.mcpTokens.revokeToken);
  const [name, setName] = useState('Claude');
  const [scope, setScope] = useState<Scope>('write');
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const endpoint = mcpEndpoint();

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    try {
      const { token } = await createToken({ name, scope });
      setNewToken(token);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: Id<'mcp_tokens'>, tokenName: string) => {
    try {
      await revokeToken({ tokenId });
      toast.success(`Revoked “${tokenName}”`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 bg-card">
      <div className="flex gap-4 p-5 sm:p-6">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
          <Bot className="h-6 w-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-foreground">
            MCP server
          </h3>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
            Let Claude, Codex or any MCP client search your library and build
            playlists as you. Tokens are shown once; revoke one to cut a client
            off.
          </p>
          <div className="mt-4 flex min-w-0 items-center gap-2">
            <code className="min-w-0 truncate rounded-lg bg-muted px-2.5 py-1.5 font-mono text-xs text-foreground">
              {endpoint}
            </code>
            <CopyButton value={endpoint} label="MCP endpoint" />
          </div>

          {newToken ? (
            <div className="mt-5 space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
              <p className="text-sm font-medium text-foreground">
                Copy this token now. Crate only keeps a hash of it.
              </p>
              <Snippet label="Token" value={newToken} />
              <Snippet
                label="Claude Code"
                value={`claude mcp add --transport http crate ${endpoint} --header "Authorization: Bearer ${newToken}"`}
              />
              <Snippet
                label="Codex (~/.codex/config.toml, then export CRATE_MCP_TOKEN)"
                value={`[mcp_servers.crate]\nurl = "${endpoint}"\nbearer_token_env_var = "CRATE_MCP_TOKEN"`}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="rounded-full"
                onClick={() => setNewToken(null)}
              >
                Done
              </Button>
            </div>
          ) : (
            <form
              onSubmit={handleCreate}
              className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <label className="sr-only" htmlFor="mcp-token-name">
                Token name
              </label>
              <Input
                id="mcp-token-name"
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
                placeholder="Which client is this for?"
                className="sm:max-w-[14rem]"
              />
              <div
                role="radiogroup"
                aria-label="Token access"
                className="flex shrink-0 rounded-full border border-border p-0.5"
              >
                {(['write', 'read'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={scope === option}
                    onClick={() => setScope(option)}
                    className={cn(
                      'rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                      scope === option
                        ? 'bg-foreground text-background'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {option === 'write' ? 'Read & edit playlists' : 'Read only'}
                  </button>
                ))}
              </div>
              <Button
                type="submit"
                className="min-h-10 shrink-0 rounded-full"
                disabled={creating || !name.trim()}
              >
                {creating ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="mr-2 h-4 w-4" />
                )}
                Create token
              </Button>
            </form>
          )}

          {tokens && tokens.length > 0 && (
            <ul className="mt-5 divide-y divide-border/70 border-t border-border/70">
              {tokens.map((token) => (
                <li
                  key={token._id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {token.name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">{token.prefix}…</span> ·{' '}
                      {token.scope === 'write' ? 'Read & edit' : 'Read only'} ·{' '}
                      {token.lastUsedAt
                        ? `Used ${new Date(token.lastUsedAt).toLocaleDateString()}`
                        : 'Never used'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="shrink-0 rounded-full text-muted-foreground hover:text-destructive"
                    onClick={() => handleRevoke(token._id, token.name)}
                    aria-label={`Revoke ${token.name}`}
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
