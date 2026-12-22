# Experimental Google Calendar read

Calendar access has been tested against a synthetic Google Calendar API. It uses `calendar_read`, separate from mail, Chat and writes. It is read-only and Google only. Outlook, CalDAV and IMAP-only accounts have none.

## Access

An assistant needs all of: an active credential, an exact `calendar_read` grant on the account, the account's local ceiling, and the actual Google scope `calendar.readonly` verified at consent and at every refresh. Holding mail read grants nothing here, and the reverse. Existing connections and default reconnects stay mail read-only; you opt an account in with an explicit per-inbox upgrade. `calendar` and `calendar.events` scopes are refused, and any token carrying them maps to no capabilities.

Adding the scope requires re-consenting to Google for that inbox. Automated tests cover Calendar against a fake Google Calendar server (`test/helpers/fake-gmail.ts`) only; live Google consent has not been verified.

## Tools

All carry `readOnlyHint: true`, and their output is wrapped as untrusted and filtered like mail.

- `list_calendars`: calendars on the account, including secondary and synced calendars.
- `list_events`: one calendar (default `primary`), a window of at most 92 days, recurring events expanded, oldest first, cursor paging. Times are UTC with the event's own time zone.
- `get_event`: one event in full.
- `free_busy`: busy intervals for up to 20 calendars.

## Filtering

Events whose title, description or location match the sensitive filter are left out of `list_events` with no marker. `get_event` answers `someWithheld` and nothing else. The audit row holds a count and a hash of the id.

`free_busy` returns times only and never reads event text, so a withheld event still occupies its slot. This is deliberate: free/busy is its purpose. Owners who object should not grant `calendar_read`.

## Owner consent, rollout and rollback

Discovery lists the four tools only when the client has an active `calendar_read` grant within the inbox ceiling and last validated provider consent. Direct calls without the grant are denied and audited. Windows are capped at 92 days, `list_calendars` pages at 50 items and `list_events` at up to 100, and `free_busy` at 20 calendars.

To enable Calendar read:

1. Upgrade one inbox in the dashboard (**Ask Google for more access**, tick **Calendar read**) or run `mailroom mailbox upgrade <mailbox> --capabilities read,calendar_read` (add `--headless` on a remote server). Google asks for `calendar.readonly` in addition to mail read.
2. Grant `calendar_read` to the specific assistant on a cable, grid slot or with `mailroom grant add <client> <mailbox> --capability calendar_read`, then restart or reconnect the assistant so it lists the Calendar tools. Mail grants are separate and unchanged.
3. Check with `list_calendars`, then read the audit log for the `list_calendars` row.

Rollback, in order of speed:

1. Remove the assistant's `calendar_read` grant (dashboard cable/grid or `mailroom grant remove <client> <mailbox> --capability calendar_read`). Effect is immediate; calls are denied and audited. Restart the assistant so it drops the tools.
2. Reconnect the inbox with the default **+ Connect inbox → Gmail** flow to drop the scope while keeping mail read, or revoke Mailroom at [Google Account permissions](https://myaccount.google.com/permissions) (which also ends mail access until you reconnect).

Calendar reads store no separate local state; only the audit history remains.
