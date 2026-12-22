# Install Mailroom

Start with the IMAP quickstart in the repository README. For Gmail through the Gmail API, configure [Gmail OAuth](providers.md#gmail-oauth-setup), then run `mailroom mailbox add` in place of the IMAP command. [Provider setup](providers.md) also covers experimental Outlook access.

## Turn on the dashboard

From the checkout, with the `mailroom` shell function and private data directory from the quickstart:

```sh
mailroom owner-key "$MAILROOM_SETUP_DIR/owner.key" \
  | sed -n '/^MAILROOM_OWNER_TOKEN_HASH=/p' >> "$MAILROOM_SETUP_DIR/mailroom.env"
printf 'MAILROOM_DASHBOARD_ORIGIN=http://127.0.0.1:8787\n' >> "$MAILROOM_SETUP_DIR/mailroom.env"
mailroom serve
```

Stop the previous server before restarting it. Open `http://127.0.0.1:8787/` and sign in with the key in `owner.key`. Mailroom still needs one active assistant token at startup. Create one with `mailroom client add my-assistant` if you have not created one yet.

## Docker Compose

The Dockerfile builds from source. It was built and started on x86-64 Linux with Docker Compose v2 before this release. Compose binds the published port to loopback, limits the service to 1 GB and keeps state in the `mailroom-data` volume.

Run from a fresh checkout with Docker Compose v2. Use a fresh private settings directory for the container so it has its own encryption key.

```sh
umask 077
mkdir -p "$HOME/.config"
MAILROOM_COMPOSE_DIR="$(mktemp -d "$HOME/.config/mailroom-compose.XXXXXXXX")"
export MAILROOM_ENV_FILE="$MAILROOM_COMPOSE_DIR/mailroom.env"
printf 'MAILROOM_ENCRYPTION_KEY=%s\nMAILROOM_ALLOWED_HOSTS=127.0.0.1\nMAILROOM_DASHBOARD_ORIGIN=http://127.0.0.1:8787\n' \
  "$(openssl rand -base64 32)" > "$MAILROOM_ENV_FILE"
docker compose build
mailroom_container() { docker compose run --rm mailroom node dist/cli/index.js "$@"; }
mailroom_container init
mailroom_container client add my-assistant
mailroom_container owner-key /data/owner.key \
  | sed -n '/^MAILROOM_OWNER_TOKEN_HASH=/p' >> "$MAILROOM_ENV_FILE"
docker compose up -d
curl -fsS http://127.0.0.1:8787/healthz
```

Keep the printed assistant token in your password manager. Read the owner key locally with `docker compose exec mailroom cat /data/owner.key` and enter it at `http://127.0.0.1:8787/`. Connect an inbox in the dashboard and grant access to the assistant there. For Gmail or experimental Outlook OAuth, add the [provider environment variables](providers.md) to the private env file and recreate the service with `docker compose up -d` before connecting the inbox.

`docker compose down` stops the service and preserves the volume. Keep the original env file and key with this installation across restarts and updates. See [operations](operations.md) for backups and remote access.

## Try the dashboard with synthetic data

In a source checkout, run `pnpm install --frozen-lockfile`, `pnpm build` and `node dist/cli/preview-dashboard.js`. Open the printed address and enter the printed fixture key. The default is `http://127.0.0.1:18787/`. Pass a port number after the script name, or `0` to let the system select a free port. The preview uses an in-memory sample inbox and permissions. OAuth completion and MCP calls are unavailable in preview mode. Stop it with Ctrl-C.
