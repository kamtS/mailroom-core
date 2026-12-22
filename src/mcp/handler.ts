import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { SERVER_INSTRUCTIONS, registerTools, type ToolContext } from './tools.js';

/**
 * Tool calls in progress, by client and JSON-RPC id. A client that gives up keeps its
 * POST open and sends `notifications/cancelled` on a new one, which reaches a different
 * per-request server, so the SDK's own cancellation cannot find the call.
 *
 * Stateless clients share no id space, so two processes on one token can collide.
 * Both calls are then cancelled: they are read-only, and only that client's own.
 */
export class InFlightCalls {
  private readonly calls = new Map<string, Set<AbortController>>();

  private key(clientId: string, requestId: string | number): string {
    return JSON.stringify([clientId, requestId]);
  }

  /** Returns the function that forgets the call. */
  track(clientId: string, requestId: string | number, controller: AbortController): () => void {
    const key = this.key(clientId, requestId);
    const entry = this.calls.get(key) ?? new Set();
    entry.add(controller);
    this.calls.set(key, entry);
    return () => {
      entry.delete(controller);
      if (entry.size === 0 && this.calls.get(key) === entry) this.calls.delete(key);
    };
  }

  cancel(clientId: string, requestId: string | number): void {
    for (const controller of this.calls.get(this.key(clientId, requestId)) ?? []) controller.abort();
  }
}

interface RpcMessage {
  id?: unknown;
  method?: unknown;
  params?: { requestId?: unknown } | null;
}

const isRequestId = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number';

/** Stateless: a fresh server per request, closed over the authenticated principal. */
export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
  { calls, ...ctx }: Omit<ToolContext, 'signal'> & { calls: InFlightCalls },
): Promise<void> {
  const { clientId } = ctx.principal;
  const message = body as RpcMessage;
  if (message.method === 'notifications/cancelled' && isRequestId(message.params?.requestId)) calls.cancel(clientId, message.params.requestId);

  const server = new McpServer({ name: 'mailroom', version: '0.1.0' }, { instructions: SERVER_INSTRUCTIONS });
  const stopped = new AbortController();
  const forget = message.method === 'tools/call' && isRequestId(message.id) ? calls.track(clientId, message.id, stopped) : undefined;
  registerTools(server, { ...ctx, discoveryOnly: message.method === 'tools/list', signal: stopped.signal });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    forget?.();
    stopped.abort();
    void transport.close();
    void server.close();
  });
  await server.connect(transport as Parameters<typeof server.connect>[0]);
  await transport.handleRequest(req, res, body);
}
