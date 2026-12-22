# Tool and CLI reference

## Tools

Tool discovery advertises Calendar, Chat and write schemas only for the client’s exact active grants within the local ceiling and last validated provider capability. The HTTP transport is stateless: each request is independent, with no session stream for `notifications/tools/list_changed`. Clients that list tools once at startup keep that catalogue until they list again. After a grant or ceiling change, restart or reconnect the assistant so it can see the new tools. Direct calls still enforce every gate and audit denials, even when a client still has an old list. Read tools are annotated `readOnlyHint: true`. Write tools use `readOnlyHint: false` and `destructiveHint: true`; draft/send are non-idempotent, while label/read-state changes are idempotent.

| Tool | Purpose |
| --- | --- |
| `list_mailboxes` | Mailboxes granted to this client |
| `search` | One mailbox or all granted, merged newest first, with cursors |
| `get_thread` | A conversation as plain text, with `someWithheld` |
| `get_message` | One message as plain text, with its attachment list and `someWithheld` |
| `get_attachment` | Decoded and scanned text, or metadata for undecodable binary, plus base64 when the assistant's mail policy allows it, up to 25 MiB |
| `inbox_report` | Metadata-only facts and cleanup candidates for a mailbox |
| `list_chat_spaces`, `list_chat_messages`, `get_chat_thread` | Experimental read-only Google Chat, behind a separate `chat_read` grant. See [Google Chat](chat.md). |
| `list_calendars`, `list_events`, `get_event`, `free_busy` | Experimental read-only Google Calendar, behind a separate `calendar_read` grant. See [Google Calendar](calendar.md). |
| `create_draft` | Experimental (Gmail only). Create a structured plain-text draft; never sends it |
| `organize_message` | Experimental (Gmail only). Manage existing user labels, archive and read state on one visible target |
| `send_email` | Experimental (Gmail only). Send a structured plain-text email; separate send grant required |

`search` takes a provider-neutral query: free text, `"phrases"`, `from:` `to:`
`subject:` `label:` `after:YYYY-MM-DD` `before:YYYY-MM-DD` `is:unread` `is:read`
`has:attachment`. Everything is quoted when rendered, so client text cannot inject
provider search operators. Pages can be shorter than `limit` even when more follow.
On Outlook, `label:` matches a top-level folder by name, otherwise a category; a text
search stops at Microsoft's limit of 1,000 results and orders by date sent; a text or
category search can return short or empty pages while it filters them locally.
Junk and deleted mail (including folders nested under Deleted Items or Junk Email)
are left out of search and threads, as on Gmail.

`inbox_report(mailbox, window)` accepts `7d`, `30d`, `90d`, `1y` or `all`. It reads
metadata only and changes nothing. It reads newest first, so a sampled report covers
the most recent messages rather than a random subset, and says so. The sample stops
at `MAILROOM_REPORT_SAMPLE_CAP`, `MAILROOM_REPORT_TIME_BUDGET_MS`, or a provider
rate limit, whichever comes first. Gmail quotas can end a report
before the sample cap or time budget. The result reports any sampling limits.
The time budget covers in-flight message reads after mailbox totals. Set the
client timeout above the time budget of 50 seconds by default.
One report runs per mailbox at a time, and work stops if the client
disconnects or sends `notifications/cancelled`, which frees the mailbox for a retry. The
oldest unread message is reported by date only. `mailroom rules report` can omit the
named sender list and user label names per mailbox.

## Owner CLI

```text
mailroom init | serve | owner-key <private-file>
mailroom mailbox add [--oauth-client <name>] [--login-hint <address>] [--headless] | list | remove <mailbox>
mailroom mailbox add --provider outlook|graph [--oauth-client <name>] [--login-hint <address>] [--headless]
mailroom mailbox add --provider imap --host <host> [--port <port>] [--starttls] --username <user> [--address <email>]
mailroom mailbox upgrade <mailbox> --capabilities read,chat_read,calendar_read,draft,organize,send [--headless]
mailroom mailbox capabilities <mailbox> read,chat_read,calendar_read,draft,organize,send
mailroom client add <name> | list | revoke <client>
mailroom grant add <client> <mailbox> [--capability read|chat_read|calendar_read|draft|organize|send]
mailroom grant remove <client> <mailbox> --all
mailroom grant list | remove <client> <mailbox> [--capability read|chat_read|calendar_read|draft|organize|send]
mailroom audit tail [-n <count>] [--follow]
mailroom rules list [<mailbox>]
mailroom rules filter <mailbox> on|off
mailroom rules disable|enable <mailbox> <rule-id>
mailroom rules add <mailbox> --id <id> --field sender|subject|body|attachment --pattern <regex> [--category <category>] [--description <text>]
mailroom rules remove <mailbox> <rule-id>
mailroom rules allow-sender|unallow-sender <mailbox> <address|@domain>
mailroom rules report <mailbox> top-senders on|off
mailroom rules report <mailbox> labels all|system
```

Custom rule patterns with nested quantifiers such as `(a+)+` are refused, though
overlapping alternation such as `(a|a)+` is not detected. An allow-listed sender is
ignored for a message embedding mail from anyone not allow-listed.

Running `mailbox add` again for the same address replaces its token. After `mailbox
remove`, also revoke access at [Google Account permissions](https://myaccount.google.com/permissions), for
Outlook in your Microsoft account or organisation settings, or for IMAP by revoking the app password on your mail server.

## Capability API and provider scopes

All Google OAuth requests include `https://www.googleapis.com/auth/gmail.readonly` for account identification and target filtering. Explicit upgrades add these scopes:

| Selected local capability | Additional requested Google scope | Accepted actual scope supporting the operation |
| --- | --- | --- |
| read | none | `gmail.readonly` or `gmail.modify` |
| chat_read | `chat.spaces.readonly`, `chat.messages.readonly`, `chat.memberships.readonly` | all three `chat.*.readonly` scopes |
| calendar_read | `calendar.readonly` | `calendar.readonly` |
| draft | `gmail.compose` | `gmail.compose` or `gmail.modify` |
| organize | `gmail.modify` | `gmail.modify` |
| send | `gmail.send` | `gmail.send`, `gmail.compose` or `gmail.modify` |

Scope names in this table use the prefix `https://www.googleapis.com/auth/`. Compose and modify intrinsically include provider send authority; Mailroom still requires a separate **send grant and send ceiling**. Full `https://mail.google.com/`, metadata-only, add-on, insert and arbitrary scopes are not accepted. Benign identity scopes may accompany the known scopes. Consent must contain every requested scope and no unrequested mail scopes; refresh may downscope but cannot expand. Missing scope information fails closed, even if a provider omits it for an unchanged refresh. Owner availability reflects the last validated scopes and is checked again when used.

`create_draft` and `send_email` accept `mailbox`, `request_id`, `to`, optional `cc`/`bcc`, `subject`, `body`. Maximum 20 total ASCII addr-spec recipients (254 characters each), subject 200 characters with no controls, body 32,000 characters and 64,000 UTF-8 bytes. No display names or internationalised addresses. Sender is the connected account; subject uses encoded UTF-8 words and body uses base64 plain text. No reply threading, custom headers, attachments, existing-draft edit or draft-send endpoint. Draft editing is deferred because it needs draft-id/message-id resolution plus filtering and concurrency semantics; this build only creates new drafts.

`organize_message` accepts `mailbox`, `request_id`, `message_id`, `add_labels`/`remove_labels` (10 existing user-label names each, 100 characters each), optional `archive: true` and `unread`. It changes one filtered message, not a whole thread. No system label input, label creation or deletion, trash, unarchive, attachments or permanent deletion. No grant of read is implied. Target contents can change upstream between validation and modification; the provider has no atomic filtered-mutation primitive here.

Request identifiers are 16–100 ASCII letters, digits, underscores or hyphens. Reuse the same identifier only for the identical validated intent. `{operation_id, status}` is the success receipt; no remote ids or mail content are included. Pending durable records replay as `uncertain`. Do not resend an uncertain intent under a new id. Grants and ceilings are rechecked on replay, so removal also stops receipt access.

`send_email` applies the assistant's mail policy before contacting the provider. `recipient_not_allowed` means a recipient's domain is outside the allowlist. `rate_limited` with `retry_after_seconds` means the hourly cap is reached. Nothing was sent in either case, and the same request identifier can be used again.

The owner API keeps its existing CSRF/session/origin requirements. `POST /owner/api/grant` validates the exact `capability` field (omission defaults to read for old callers); `enabled` adds/removes that one capability. `POST /owner/api/grants/remove-all` removes all grants for one pair. `POST /owner/api/mailbox/capabilities` takes an exact unique capability array and removes grants outside the new ceiling. `connect/start` defaults to read; write selection requires `mailboxId` for an existing inbox plus explicit `capabilities`. `connect/finish` checks that the returned account matches. `POST /owner/api/client/config` takes `clientId` and a complete `config` with `sendsPerHour` (whole number, at least 1), `recipientDomains` (exact domains) and `binaryAttachments` (`allow` or `deny`). Credential revoke and inbox disconnect remain separate operations. CLI commands are owner actions and should be invoked only with deliberate live authority.

The optional provider-neutral `MailProvider.writes` interface contains `createDraft`, `sendEmail`, `organizeMessage` and a synchronous pre-effect callback. Unsupported providers fail closed. Outlook maps its scopes to `read` only and does not implement `writes`; adding Outlook writes needs its own owner decision, scope mapping and the same pre-effect callback and non-retry behaviour.
