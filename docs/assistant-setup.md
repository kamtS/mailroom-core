# Connect an assistant

Give each assistant its own token so you can change or revoke its access independently. Use the dashboard's **+ Connect assistant** flow or the [owner CLI](reference.md#owner-cli). The dashboard calls an assistant token a key. Tokens are shown once. Save each one in a password manager or your client's secret store.

## Connection settings

Use **Streamable HTTP**, the Mailroom address ending in `/mcp`, and `Authorization: Bearer <assistant-token>`. For a server on the same machine, use `http://127.0.0.1:8787/mcp`. With an HTTPS proxy, use its configured address, such as `https://mail.example.com/mcp`. The client process needs a route to that address. OAuth-only MCP connectors need an authentication flow Mailroom does not provide.

The dashboard offers setup instructions for Claude Code, VS Code, Cursor, T3 Code and other compatible clients. Use the client’s private configuration, an environment variable or a secret prompt to supply the token. Keep tokens out of repositories, shared settings, logs and chats.

| Client | Configuration |
| --- | --- |
| Claude Code | Add a user-scoped HTTP server with an `Authorization` header. You can reference `${MAILROOM_ASSISTANT_TOKEN}` in the JSON and supply it in the process environment. See the [Claude Code MCP guide](https://code.claude.com/docs/en/mcp). |
| VS Code | Run **MCP: Open User Configuration**. Add an HTTP server with an `Authorization` header using a password input, as shown in the dashboard. See the [VS Code MCP guide](https://code.visualstudio.com/docs/agent-customization/mcp-servers). |
| Cursor | Add the URL and header to your user `mcp.json`. Use `${env:MAILROOM_ASSISTANT_TOKEN}` to read the token from the Cursor process environment. |
| Other client | Choose Streamable HTTP and configure the custom bearer header. |

## Grant and verify

1. Reload the client's MCP configuration and call `list_mailboxes` to check authentication. A new token sees no inboxes.
2. On the dashboard, drag a cable from the assistant to an inbox or open its grid slot. Select **Read** and check the assistant and inbox before saving.
3. Ask it to run `list_mailboxes` again, then make a small search. Check **History** or run `mailroom audit tail` to see the requests.

Reload the client after grant or ceiling changes. Some clients only fetch tool discovery at startup. Direct calls check the current permission even when the client has an outdated tool list. Any content the client reads can reach its model provider.

## Remove access

Remove a grant to stop future access to that inbox, or revoke the token to stop all future use of that credential. A lost or revoked token cannot be recovered. Create a replacement and grant only the required access. Keep at least one active token so Mailroom can restart.

## Chat read

Experimental Google Chat uses a separate `chat_read` grant. Upgrade the inbox, grant that capability to the intended assistant and reconnect the client to discover the tools. A client without the grant receives the same error as for an unknown inbox. See [Google Chat](chat.md). [Google Calendar](calendar.md) works similarly with `calendar_read`.

## Experimental writes

Draft, Organise and Send are experimental (Gmail only, tested against a synthetic Gmail server). They require an explicit per-inbox upgrade and an independent grant for each capability. Grant only the capabilities needed. A draft creates new plain-text content, organise affects one message's labels or read/archive state, and send submits a new plain-text email. Use the same request ID and payload for any replay. An `uncertain` result needs human reconciliation before a new attempt. See the [tool reference](reference.md#capability-api-and-provider-scopes).
