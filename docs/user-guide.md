# Manage Mailroom access

Use the dashboard to control inbox connections and assistant access.

The owner key signs you into these controls. An assistant token authenticates one assistant. A grant gives that assistant one capability on one inbox; Google consent and the local inbox ceiling separately limit what Mailroom can do.

## Change assistant access

The dashboard shows who can use which inbox. Switch between two views with **Wiring** and **Grid**; both show the same access. Phones open on the grid.

- **Wiring:** assistants on the left, inboxes on the right. Each connection is a cable with a tag listing its permissions: R (Read), C (Chat read), K (Calendar read), D (Draft), O (Organise), S (Send). A red cable can send. A striped cable goes to an inbox whose sensitive-mail filter is off. Hover over an assistant, inbox or tag to light up just its cables. Cables show permission, not live traffic.
- **Grid:** one row per assistant and one column per inbox. Each slot shows that pair's permissions.

Connections that share an explicit **Agent** name (for example `Research` across multiple devices) appear as one agent entry on the dashboard. Grouping never guesses from connection names, and standalone harnesses such as T3 Code stay separate when **Agent** is left blank. Inside an agent entry, shared permission controls preview the exact enrolled surfaces they would change and keep narrower per-surface restrictions unless you change them; connection status, audit history and revocation stay separate per surface, and missing or unsupported integrations (Mail, experimental Google Calendar, experimental Google Chat) are shown explicitly.

To give access, drag from an assistant's plug to an inbox socket, or click the plug and then click an inbox. In the grid, click the slot. A small editor opens with nothing ticked: tick each permission you want, check the **Preview changes** summary showing the affected connection(s) and resulting effective permissions, and confirm the save. Nothing changes until you do. Adding **Send** asks for a second confirmation. After saving, Mailroom reloads from the server and confirms the effective permissions. Permissions the inbox doesn't allow are greyed out, with a link to its settings. Access covers all mail passing that inbox's privacy settings. There are no per-label or per-sender grants.

To change or remove access, click the cable's tag or the grid slot, then untick permissions. Unticking everything changes the button to **Unplug cable**.

After a grant change, the dashboard asks you to restart or reconnect that assistant. Mailroom answers each request separately and does not keep an open session that can push a new tool list. Assistants that list tools once when they start, including some gateways, keep showing the old list until they reconnect. Direct calls still check the current grants.

Select an assistant to see its status, the inboxes it is wired to, its setup steps and **Disconnect**. Disconnecting revokes its key and unplugs every cable. The last connected assistant can't be disconnected; connect a replacement first. Select an inbox for its allowed permissions, extra Google consent (Gmail only), filter and **Disconnect inbox**.

**History** lists the latest recorded requests and owner changes. The status strip at the top names any assistant that can send and any inbox with its filter off.

### Connect an assistant

Mailroom doesn't create assistants. **+ Connect assistant** first asks whether you are changing an assistant that is already connected (pick it to open its access panel; no new key is made) or connecting a new app or harness. A new app (Claude Code, VS Code, Cursor or another MCP client) gets its own key:

1. Pick the app. Connectors that need a browser sign-in (OAuth), such as Claude.ai or ChatGPT, can't connect yet.
2. Name the connection, and optionally set its **Agent** (to group multiple surfaces of one personal assistant together) and **Device**. Use one per computer, so you can cut one off without the others. Leave **Agent** blank to keep a harness separate.
3. Follow the numbered steps, using the **Copy** buttons for commands and snippets. The key is shown once, only while that panel is open. Use the app’s private configuration or secret store.
4. When the app makes its first request, the panel turns green. Select **Wire it to an inbox**. It starts with no access.

| Action | Effect |
| --- | --- |
| Untick a permission | Removes that one permission for one assistant on one inbox. Its key and other cables remain. |
| Unplug cable | Removes every permission for that assistant on that inbox. |
| Disconnect assistant | Permanently disables that assistant token for future requests. Other assistants and dashboard sign-in are unaffected. |
| Disconnect inbox | Removes the saved local connection and all grants for that inbox. Original mail stays with your provider. |
| Remove the provider's permission | Revokes Mailroom's consent through your Google Account connections, or your Microsoft account or organisation settings. Disconnect locally as well to remove the saved connection. |

These actions cannot recall information already returned to an assistant. Keep at least one active assistant credential: Mailroom requires one when starting.

To replace a lost key, connect the app again, wire the new connection to the intended inboxes, then disconnect the old one. See [Assistant setup](assistant-setup.md).

## Reconnect an inbox

Use **+ Connect inbox**, then Gmail or experimental Outlook, again for an expired connection. Follow [Start using Mailroom](getting-started.md), including the full localhost callback address.

Selecting the same account updates its saved connection. Privacy settings and existing read grants remain. Default Gmail reconnect removes upgraded capabilities and their grants. Selecting another account creates a separate inbox with no assistant access.

## Set privacy controls

“Turn filter off” and “Turn filter on” change the sensitive-mail filter for every assistant granted that inbox. Select the inbox to find the filter control. Review the confirmation: it names the inbox and every affected assistant. Turning the filter off can expose sensitive mail to every assistant with access.

The filter withholds matching messages, including many password resets and one-time codes. It can miss sensitive mail and hide ordinary mail. Filter accuracy and long-term reliability remain unverified.

Attachments decoded as text are scanned. Binary attachments, such as PDFs and images that cannot be decoded as text, are not scanned internally. New assistants receive only the filename, type and size, with a withheld note. You can allow downloads in the assistant's [mail policy](#set-an-assistants-mail-policy). The parent message and filename are still checked first, but a sensitive document can pass.

Inbox reports read metadata: details such as sender, date and labels, rather than subjects or bodies. Only sender-based filter rules apply to reports. An ordinary sender's address and count can therefore appear despite sensitive message content.

The inbox inspector displays counts of custom rules, disabled rules and allowed senders. Detailed rule changes and report privacy settings use the owner CLI; see [Tool and CLI reference](reference.md#owner-cli).

## Set an assistant's mail policy

Select an assistant, change **Mail policy**, then select **Save mail policy**. The policy applies to that assistant across all its inboxes. Changes take effect on its next request.

| Setting | Default | Effect |
| --- | --- | --- |
| **Sends per hour across all inboxes** | 60 | Limits send attempts in any rolling 60 minutes. Failed and uncertain attempts count. Repeating a request with the same identifier does not. |
| **Allowed recipient domains** | Blank | Blank allows every domain. Otherwise every To, Cc and Bcc address must use a listed domain. `example.com` does not cover `sub.example.com`. |
| **Unscanned binary attachments** | Withhold bytes | **Allow bytes** lets the assistant download files Mailroom cannot scan. |

These settings grant nothing: sending still needs the inbox allowance and a **Send** grant.

When you upgrade from a version without mail policies, existing assistants keep binary downloads (**Allow bytes**) and get the 60-per-hour send cap with no domain limit. Assistants connected after the upgrade start with **Withhold bytes**. Review existing assistants after upgrading.

## Understand where mail goes

**What leaves Mailroom** explains the read scope and disclosure limits. Mail returned to an assistant reaches its model provider under that provider's data terms. Mailroom does not record which AI provider runs an assistant. Connection names such as Claude or Cursor do not establish a provider. Check the assistant's actual settings before granting access.

Removing a grant, revoking a credential, or changing a filter cannot recall information already returned. An assistant may share that information through its other tools.

## Read status and activity

The dashboard status strip and footer timestamp confirm that the dashboard loaded from Mailroom. They do not confirm that Google, Microsoft or your IMAP server still accepts every inbox connection. Provider health is checked when an assistant uses the inbox.

**History** (**Recent activity**) shows up to 30 of the latest recorded requests, with time, assistant, inbox, action and outcome. It excludes queries, message details and withheld counts. It does not show whether an assistant is online.

This view is not a conversation transcript or proof that mail stayed private. An assistant's other tools can share information after Mailroom returns it.

Reload the page (or select **Refresh** in **History**) to update the view. After “Connection interrupted”, check your connection to the configured Mailroom address and reload before relying on displayed information.


## Enable experimental Google Chat and Calendar read

**Chat read** lets one assistant read Google Chat spaces and messages for a Google account, and **Calendar read** lets it read calendar events and free/busy times. Both are experimental (tested with synthetic Google providers), separate from mail access and use the same sensitive-content filter. Select an inbox, choose **Ask Google for more access**, tick the capability you want and finish the callback, then grant it on a cable. A default inbox reconnect stays mail read-only. See [Google Chat](chat.md) and [Google Calendar](calendar.md).

## Enable experimental write capabilities

Draft, Organise and Send are experimental (Gmail only, tested with synthetic Gmail). Select an inbox, then **Ask Google for more access**. Tick Draft, Organise and/or Send deliberately (Read stays included automatically). Confirm the Google account, finish the full-address callback and refresh. Provider scopes may include broader powers: compose and modify allow sending at Google, but do not give an assistant send authority in Mailroom. No assistant grant is added by an upgrade. A default **+ Connect inbox → Gmail** reconnect remains read-only: it removes upgraded capabilities and their grants, keeps existing read grants and privacy settings, and never restores a disabled read ceiling. A later upgrade adds availability only; removed grants must be explicitly created again.

**Permissions this inbox allows** (shown as **Mailroom allowance** in assistant panels) tracks provider consent availability and local allowed state separately. Select **Disallow** beside a capability to remove all grants for it on that inbox. Re-allowing it never restores deleted grants. If disallowing removes a grant an assistant already listed, restart or reconnect that assistant so it drops the old write tools. To grant an allowed capability, open the cable tag or grid slot (or **Edit access** in the assistant panel), tick the exact capability, review the preview and save. Unavailable capabilities cannot be granted. Read, Draft, Organise and Send are independent; Draft cannot send and Organise cannot draft or send. An assistant with only writes gets operation receipts, not message contents.

Open a cable tag or grid slot to untick one capability, or untick all of them and select **Unplug cable** to remove every capability for that assistant on that inbox while keeping its key and other cables. **Disconnect** in an assistant panel revokes the whole credential. **Disconnect inbox** removes that inbox’s saved connection and grants. The sensitive-mail filter remains inbox-wide, including targeted organisation writes.

Draft creates a new plain-text draft only. Send sends a new plain-text email. Organisation adds/removes existing user labels, archives or sets read state on one visible message. No attachments, draft editing, sending an existing draft, trash or permanent deletion are supported. Sending is an external side effect and cannot be rolled back by Mailroom.

Every write uses a stable request identifier. After `uncertain`, do not retry with a new identifier: a provider may already have completed the action. Check Gmail directly before trying again. The same identifier returns the stored receipt without repeating the effect. See [Operations](operations.md).
