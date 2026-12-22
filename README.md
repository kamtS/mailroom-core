# Mailroom

Mailroom is a self-hosted [MCP](https://modelcontextprotocol.io/) gateway for email. This repository contains the complete product, including the owner dashboard and its permission controls. Connect a mailbox once, then give each assistant its own token and choose which inboxes it can read.

## Why use a gateway?

A mailbox login gives an assistant the account's privileges. A Mailroom token gives it only the operations you grant. You can start with read access to one inbox, with sensitive mail withheld by default and every call logged, and revoke the token without changing the mailbox login. The filter is a heuristic and can miss sensitive mail, and read-only access does not stop an assistant passing on what it reads.

## Quickstart

Run Mailroom and your assistant on the same machine. You'll need Node.js 22.13+, pnpm 11.22.0, OpenSSL, and an IMAP mailbox whose server accepts an app password. An IMAP app password can carry full-mailbox access because IMAP has no read-only scope; Mailroom enforces read-only access in code, so use an IMAP-only app password where the server offers one. Microsoft 365 and Outlook.com do not accept password sign-in for IMAP; use the experimental Outlook integration instead. [Gmail app passwords](https://support.google.com/mail/answer/185833) require 2-Step Verification and depend on account policy. Gmail over IMAP has not been tested for this release; [Gmail with OAuth](#gmail-with-oauth) is the tested Gmail route.

1. Clone and build.

   ```sh
   git clone https://github.com/kamtS/mailroom-core.git
   cd mailroom-core
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. Save the encryption key outside the checkout. Keep this file across restarts. Losing it means reconnecting your mailboxes. Run the remaining commands in the same shell. To use `mailroom` in a new terminal, return to the checkout, set `MAILROOM_SETUP_DIR` to the printed path and run the last line of this step again.

   ```sh
   umask 077
   mkdir -p "$HOME/.config"
   MAILROOM_SETUP_DIR="$(mktemp -d "$HOME/.config/mailroom.XXXXXXXX")"
   printf 'MAILROOM_ENCRYPTION_KEY=%s\nMAILROOM_HOME=%s/data\n' \
     "$(openssl rand -base64 32)" "$MAILROOM_SETUP_DIR" > "$MAILROOM_SETUP_DIR/mailroom.env"
   printf 'Settings saved in %s\n' "$MAILROOM_SETUP_DIR"
   mailroom() { node --disable-warning=ExperimentalWarning --env-file="$MAILROOM_SETUP_DIR/mailroom.env" dist/cli/index.js "$@"; }
   ```

3. Initialise storage.

   ```sh
   mailroom init
   ```

4. Connect your mailbox, replacing the example host and address. Paste its app password at the prompt.

   ```sh
   mailroom mailbox add --provider imap --host imap.example.com --username you@example.com
   ```

5. Create an assistant token. Save it in your password manager when it is printed.

   ```sh
   mailroom client add my-assistant
   ```

6. Grant read access to that inbox. Use the same address as step 4.

   ```sh
   mailroom grant add my-assistant you@example.com
   ```

7. Start the gateway.

   ```sh
   mailroom serve
   ```

8. From a second terminal, configure the assistant for Streamable HTTP at `http://127.0.0.1:8787/mcp` with `Authorization: Bearer <assistant-token>`. For Claude Code, register the server with this command. Supply `MAILROOM_ASSISTANT_TOKEN` from your password manager in the environment that launches Claude Code.

   ```sh
   claude mcp add-json --scope user mailroom '{"type":"http","url":"http://127.0.0.1:8787/mcp","headers":{"Authorization":"Bearer ${MAILROOM_ASSISTANT_TOKEN}"}}'
   ```

   For Cursor, merge this entry into your user MCP configuration. Provide the same environment variable to the Cursor process.

   ```json
   {
     "mcpServers": {
       "mailroom": {
         "url": "http://127.0.0.1:8787/mcp",
         "headers": { "Authorization": "Bearer ${env:MAILROOM_ASSISTANT_TOKEN}" }
       }
     }
   }
   ```

9. Ask the assistant to run `list_mailboxes`, then ask what arrived today. In the server terminal, stop Mailroom with Ctrl-C and run `mailroom audit tail` to see the list and search calls. To inspect the log while Mailroom runs, use the same shell function and private settings path in a second terminal.

### Gmail with OAuth

Follow the [Google Cloud registration steps](docs/providers.md#gmail-oauth-setup). Add your OAuth client settings to the private env file, then use `mailroom mailbox add` at step 4. Gmail OAuth is required for the experimental write, Calendar and Chat tools.

### Docker Compose

The [Compose quickstart](docs/install.md#docker-compose) builds from the provided Dockerfile, publishes the dashboard on loopback and keeps SQLite in a named volume. The image was built and started on x86-64 Linux with Docker Compose v2 before this release.

### Dashboard

[Turn on the owner dashboard](docs/install.md#turn-on-the-dashboard) in your installation, or [try it with synthetic data](docs/install.md#try-the-dashboard-with-synthetic-data) before setting up a mailbox.

## How access works

Mailroom stores provider credentials encrypted in SQLite. An MCP request needs an active assistant token, an exact inbox grant, an inbox capability ceiling that permits the operation, and verified provider authority. New tokens start with no access. New connections start read-only. The owner dashboard manages all four controls through connection and grant settings.

Mailroom audits tool calls before returning mailbox content. Experimental Gmail writes also require a separate inbox upgrade and a durable record of intent before contacting the provider. An uncertain write outcome needs human reconciliation. Each assistant is limited to 60 send attempts an hour by default, with an optional recipient domain allowlist. See the [security model](docs/security-model.md).

## Providers and verification limits

| Capability | Status |
| --- | --- |
| Gmail read (Gmail API) | Gmail consent, refresh and a bounded report were verified with a real account before this release. |
| IMAP over TLS | Connection, search and audit log verified with a live Mailcow mailbox for this release. Gmail over IMAP and other servers remain unverified. |
| Microsoft 365 and Outlook.com read | Experimental. Tested against synthetic Microsoft Graph. |
| Google Calendar read | Experimental. Tested against a synthetic Google Calendar API. |
| Google Chat read | Experimental. Tested against a synthetic Google Chat API. |
| Gmail draft and organise | Experimental. Tested with synthetic Gmail. Real draft acceptance and changes remain unverified. |
| Gmail send | Experimental. Tested with synthetic Gmail. Real delivery remains unverified. Mailroom avoids automatic retries, and an `uncertain` receipt requires a human check. |

For 1.0, the target is live Gmail, IMAP and Outlook reads plus verification of at least one write path. See [provider setup](docs/providers.md).

## Limits

- Read access covers all unfiltered mail in the granted inbox. The filter can miss sensitive mail or hide ordinary mail. Text attachments are scanned, while binary contents remain unscanned. New assistants receive only metadata for binary attachments unless the owner allows downloads; assistants that already existed when you upgraded keep binary downloads. The attachment limit is up to 25 MiB (default and maximum) and can exceed a client's response budget.
- Returned content may leave your network through the assistant or its model provider. Mailroom marks mail as untrusted. Model behaviour remains outside its control. Control of the running gateway can expose the broader provider credentials it holds.
- Assistants need network access to Mailroom and support for a custom `Authorization` header. OAuth-only MCP connectors cannot connect directly. Keep HTTP on loopback and use HTTPS for network access. See [operations](docs/operations.md).
- Not in this version: Outlook or IMAP writes, per-label or per-sender grants, encryption key rotation, OAuth for remote connectors (such as Claude.ai or Claude Desktop connectors), and multi-owner installations (one owner per server).

## Documentation

[Dashboard guide](docs/user-guide.md) · [Assistant setup](docs/assistant-setup.md) · [Tools and CLI](docs/reference.md) · [All guides](docs/README.md)

## Licence

Copyright © 2026 DJ Johnson & Co. [AGPL-3.0-only](LICENSE) · [Contributing](CONTRIBUTING.md) · [Report a security issue](SECURITY.md)
