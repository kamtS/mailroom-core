# Fix connection problems

Check that your browser or assistant can reach Mailroom before changing credentials or inbox permissions.

The owner key signs into the dashboard. Assistant tokens belong in assistant settings. Provider consent or an IMAP app password separately permits Mailroom to access a mailbox; these credentials are not interchangeable.

## Dashboard will not open

Open the dashboard at the configured origin. If you use an HTTPS proxy or VPN, verify that it is reachable from this device. For a loopback setup, use `http://127.0.0.1:8787/` on the server itself.

If “Connection interrupted” appears, displayed information may be old. Restore your connection and reload the page (or select **Refresh** in **History**). A successful reload clears the interruption notice. If the failure persists, check the service logs and proxy settings; see [Operations](operations.md).

## Sign-in key rejected

Use the dedicated owner key, without surrounding spaces or a copied newline. An assistant token cannot sign in, even if its assistant is named `owner`. Check or replace the key using the owner CLI; see [Operations](operations.md).

Sessions end after eight hours, on sign-out, or when Mailroom restarts. Sign in again after an unexpected return to the sign-in page. Reload the page when asked before retrying a change. After repeated attempts, wait a minute before trying again.

## Inbox connection fails

- “Need admin approval” from Microsoft means the company blocks personal consent. A company administrator has to approve Mailroom.
- An Outlook connection refused for “wider than read-only” means the app holds more than `Mail.Read` and `User.Read`. Remove the extra permissions in Microsoft Entra, then revoke the app's consent and reconnect.

- If no sign-in tab opens, select the sign-in link again. Allow the browser to open the link, then keep the original dashboard tab open.
- A failed localhost page after consent is expected. Copy its full address into **Full localhost address from your browser**; never share it.
- A missing, partial, expired or previously used callback address is refused. Close the panel and start again with **+ Connect inbox**.
- Sign-in must finish within 10 minutes of preparation. The token exchange has a 30-second timeout.
- Closing the connection panel cancels a pending attempt. Signing out also discards it. Start again after cancellation or a failed finish.
- If the provider refuses consent or no sign-in option is available, check the [provider configuration](providers.md).

A failed finish grants no new assistant access. After a network interruption, refresh the inbox list before retrying: a change may have completed before its response was lost.

## Assistant sees no inboxes

Confirm the assistant has its own token and can reach Mailroom. On the dashboard, check it has a cable to the intended inbox; wire one if absent. New assistants and new inboxes have no automatic grants.

A revoked token cannot be restored. Create a replacement, save it privately and grant the intended inboxes. Lost tokens cannot be retrieved. Follow [Assistant setup](assistant-setup.md).

## Assistant still reports read-only after a write grant

The dashboard can show Draft, Organise or Send while the assistant still lists only read tools. Mailroom advertises write tools from the grants that exist when the client lists tools. Some assistants list once at startup and do not ask again. Mailroom’s HTTP transport has no session stream for a tool-list change notification, so a restart or reconnect is required after a grant or ceiling change. Direct calls still enforce the current grants. Follow [Assistant setup](assistant-setup.md).

## Reports time out

Start with a small test: ask your assistant for a seven-day inbox report examining at most 25 messages. The report tool accepts `window: "7d"` and `sample_cap: 25`.

For larger reports, set the assistant's request timeout above the server's 50-second budget; 90 seconds is one option. Follow the assistant's configuration instructions.

“Already running” means another report on that mailbox has not finished. A cancelled or timed-out report frees the mailbox, and any report ends within about its budget, so wait a minute before trying again. If the message persists, check the server logs or restart Mailroom. Avoid rapid retries and leave the sensitive-mail filter enabled. See [Operations](operations.md).

## Mail or counts differ

The sensitive-mail filter can hide ordinary mail. Check the inbox's privacy settings before changing them. Turning filtering off affects every assistant with access to that inbox.

Reports inspect newest messages first within a configured sample cap and time budget. Gmail rate limits can stop a report well before either limit, and the report says so. Sampled results are not whole-inbox totals. Report filtering checks senders only; it does not inspect subjects or bodies.

Search pages can contain fewer results than requested. Continue through available pages rather than treating a short page as the end. Consult [Using Mailroom](user-guide.md) for filter and attachment limits.


## Chat read unavailable

Check the four controls: an active assistant credential, an exact `chat_read` grant on this inbox, `chat_read` in the inbox's local ceiling, and Chat consent on the Google account. A default reconnect removes Chat availability; upgrade the inbox again and re-grant. After a grant, restart or reconnect the assistant. If the Google Chat API is not enabled for the project or the account cannot use it, calls fail closed with a provider error. A message missing from a list may be withheld by the sensitive filter. Do not disable the filter to find it. Steps: [Google Chat](chat.md).

## Write capability unavailable or uncertain

Check all independent controls: active assistant credential, the exact capability grant on this inbox, the local inbox capability ceiling, and provider consent availability. A broad Google scope does not grant an assistant access. Upgrade the intended existing inbox explicitly only when you want new capabilities. Missing or unapproved token scopes fail closed at consent/refresh; repeated reconnects do not bypass this check.

An uncertain write can have completed remotely. Do not automatically retry, or use a new request id. Check Gmail directly and reconcile the intent before trying again. Repeating the same id with the same payload returns its recorded receipt without another provider call. Reusing an id for changed content is refused. A missing or withheld organisation target gives the same “Target unavailable” result; do not disable the inbox-wide filter to bypass that result.
