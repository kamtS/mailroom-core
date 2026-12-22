# Start using Mailroom

Finish the [installation steps](install.md) first. Open the dashboard at the address you configured. For the loopback setup, use `http://127.0.0.1:8787/`.

## Sign in

Paste the dedicated owner key into **Owner sign-in key**. The owner key is for the dashboard. An assistant token authenticates MCP calls. Provider consent or an IMAP app password gives Mailroom access to the selected mailbox.

## Connect an inbox

For IMAP, choose **+ Connect inbox → IMAP**, then enter your server, username and app password. Use the server's TLS settings. Choose an IMAP-only app password where available.

For Gmail or experimental Outlook, configure the [provider's OAuth client](providers.md) first. Choose **+ Connect inbox**, select Gmail or Outlook, then prepare sign-in.

1. Open the provider sign-in link and approve the intended account. New connections request read-only mail access.
2. The browser tries to open a localhost address. A failed page is expected. Copy its full address into **Full localhost address from your browser** in the dashboard.
3. Select **Connect inbox** within ten minutes. Keep the callback address private.

The new inbox starts with the sensitive-mail filter enabled and no assistant grants. A default Gmail reconnect keeps read grants and privacy settings, and removes upgraded capabilities and their grants.

## Connect an assistant

Create a token from **+ Connect assistant**, where the dashboard calls it a key, and follow the instructions for your app. Grant the assistant **Read** via the wiring view or grid, then check `list_mailboxes` from that client. See [Assistant setup](assistant-setup.md) and [Manage access](user-guide.md).
