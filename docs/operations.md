# Operate Mailroom

## State and credentials

The Node service stores state in `MAILROOM_HOME` (default `~/.mailroom`). The container stores it in `/data`. The SQLite database holds mailbox credentials, assistant token hashes, grants, audit history and write intent records. `config.json` can hold named OAuth clients. Keep it and any environment files private.

Keep the database encryption key separately from the database backup. A running process needs both. Rotate an assistant token by making a replacement, granting it only the required access, testing it and revoking the old credential. The server requires at least one active assistant token.

## Reach Mailroom from another device

Keep the application port bound to loopback, or reachable only on an isolated container network. Put an HTTPS reverse proxy in front and restrict it to your private network. A service such as Tailscale Serve can provide private HTTPS when it runs on the same host as a loopback listener.

- Set `MAILROOM_ALLOWED_HOSTS=mail.example.com` to the hostname the proxy forwards. This replaces the default host list. Add `127.0.0.1` if you also need loopback access.
- Set `MAILROOM_DASHBOARD_ORIGIN=https://mail.example.com` for the dashboard. Additional exact origins go in `MAILROOM_DASHBOARD_ORIGINS` as a comma-separated list. Add their hosts to the host allowlist. Each origin has its own login.
- Have the proxy overwrite forwarded client IPs. Set `MAILROOM_DASHBOARD_TRUSTED_PROXIES` only to immediate peers that replace `X-Forwarded-For` with a single verified client IP. Otherwise Mailroom limits sign-ins by the socket IP, which can put all clients behind that proxy in one bucket.
- Set proxy timeouts above the report time budget. Use HTTPS Strict Transport Security at the HTTPS terminator.
- Keep the proxy endpoint reachable from the machine making MCP requests. Remote connectors need their own route to a restricted network and must support a custom bearer header.

After a change, check `/healthz`, owner sign-in and dashboard refresh from each configured address. A request to `/mcp` without a token should return 401. An MCP request with a browser `Origin` should return 403. The health endpoint returns only service status and accepts any host header.

The dashboard uses an HttpOnly, SameSite Strict session cookie and sets Secure on HTTPS. Owner sessions expire after eight hours, after sign-out, or on restart. To rotate the owner key, run `mailroom owner-key /path/outside/repo/owner-next.key`, replace `MAILROOM_OWNER_TOKEN_HASH` with the printed setting and restart. Test the new key. The old one should fail. Assistant tokens and provider credentials are independent.

## Back up and restore

Use SQLite's backup mechanism or stop Mailroom before copying its database. Copying only the live database file can omit changes in the write-ahead log. Preserve the encryption key separately, the matching OAuth configuration, deployment settings, and the owner key and hash. The assistant tokens live with their clients. Only hashes are stored in the database.

For a restore, stop the service and preserve the current state before replacing it. Restore the matching key and provider settings, preserve private ownership and permissions, then verify sign-in and grants. An older backup can restore revoked credentials or lose write intent records. Review grants and reconcile outstanding writes before resuming. In-place encryption-key rotation is unavailable.

## Updates and rollback

Run `pnpm check` before updating a source deployment. Keep the previous app version and a consistent backup. Verify health, sign-in and an existing client's bounded read after updating.

The first start on a version with mail policies adds them to the database in one transaction. If it fails, the database stays as it was. Existing assistants keep binary attachment downloads and new ones start without them. See [mail policy](user-guide.md#set-an-assistants-mail-policy).

Before rolling back to code that rejects broader provider scopes, stop writes, reconcile uncertain intents, remove affected grants and ceilings, then reconnect affected accounts with read-only consent. Restoring an old database to retry a write can duplicate a provider operation. Reconcile an uncertain write against the provider before issuing a new request. Rolling back code does not recall sent mail.

Use the [owner CLI](reference.md#owner-cli) for custom filter rules, report privacy and audit history. Use [Troubleshooting](troubleshooting.md) for connection failures.
