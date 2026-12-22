# Experimental Google Chat read

Chat is its own capability, `chat_read`, separate from mail, Calendar and writes. It is read-only and Google only. Outlook and IMAP accounts have none. Chat access has been tested against a synthetic Google Chat API. See the [security model](security-model.md).

## 1. Consent for one inbox

Adding Chat means re-consenting to Google. Do it for one inbox you choose.

- A default **+ Connect inbox → Gmail** reconnect requests mail read only. It never adds Chat, and it drops any Chat availability the inbox had.
- Open the inbox, choose **Ask Google for more access**, and tick **Chat read** (Read stays included automatically). From a terminal: `mailroom mailbox upgrade <mailbox> --capabilities read,chat_read`. Add `--headless` on a remote server.
- Confirm Google shows the account you expect and the three read-only Chat scopes: `chat.spaces.readonly`, `chat.messages.readonly` and `chat.memberships.readonly`. Finish the full-address callback. Mailroom refuses a returned account that does not match the inbox.
- Before consenting, check the Google Cloud project has the Google Chat API enabled and that the three scopes are on its consent screen. Chat user access can depend on the account type, so confirm it works for this account.

An upgrade sets the inbox's local ceiling to the capabilities you selected, removes grants outside it and adds no assistant grants. It adds no Calendar or write scopes unless you select them. You can later disallow or re-allow `chat_read` on the inbox without re-consenting to Google (dashboard **Permissions this inbox allows**, or `mailroom mailbox capabilities <mailbox> read,chat_read`).

## 2. One exact grant to one assistant

Open the cable tag or grid slot for that assistant and inbox (or **Edit access** in the assistant panel), tick **Chat read**, check the preview and save. From a terminal: `mailroom grant add <client> <mailbox> --capability chat_read`.

- Chat read does not imply mail read, and mail read does not imply Chat. Grant each on purpose.
- Grant it to one assistant first. Leave other assistants and other inboxes without it.
- Restart or reconnect the assistant so it lists the newly granted Chat tools. Direct calls without a grant remain denied and audited. Mailroom's HTTP transport has no tool-list change notification. See [Assistant setup](assistant-setup.md#chat-read).

## 3. Roll back

Do these in order. Each one stands alone, so stop at the first that gives you what you need.

1. **Revoke the grant.** Inspect the grant and remove `chat_read`, or run `mailroom grant remove <client> <mailbox> --capability chat_read`. The assistant's next call is refused the same way an ungranted inbox is. Restart the assistant so it drops the tools.
2. **Drop the per-inbox upgrade.** Select **Disallow** beside **Chat read** under **Permissions this inbox allows**, which also removes every `chat_read` grant on that inbox. Then reconnect the inbox with the default **+ Connect inbox → Gmail** flow, which requests mail read only and removes Chat availability. Re-allowing later never restores deleted grants.
3. **Revoke Google consent.** At [Google Account permissions](https://myaccount.google.com/permissions), remove Mailroom's access for that account. This stops the stored token at Google, so it also ends mail access until you reconnect.

Chat reads leave nothing to undo at Google. The audit history stays.

## 4. Owner live check

To check a connection after granting access, use a space with synthetic messages.

Set up, in Chat as that Google account:

- One test space, new and used only for this, with one conversation of two or three messages you type yourself.
- In that space, one thread of two messages. Use plain synthetic text, for example `mailroom-check alpha` and `mailroom-check beta`. Put no names, numbers, links or credentials in them.

From the assistant, ask it to call each tool and expect:

| Tool | Call | Expected |
| --- | --- | --- |
| `list_chat_spaces` | the inbox | Output wrapped as untrusted email-derived content. Your test space is listed with its `spaces/...` name, display name and type. `page_truncated` is `false` unless you have many spaces. |
| `list_chat_messages` | the inbox and the test space name | Your synthetic messages, oldest and newest as Google returns them, each with `name`, `thread_name`, a UTC `date`, `sender` and `text`. Text is capped at 240 characters per message. |
| `get_chat_thread` | the inbox and the full thread name (`spaces/.../threads/...`) from the previous result | Only the thread's messages, oldest first, with `someWithheld: false` and `truncated: false`. |

Then confirm the controls:

- An assistant without the grant gets the same error as for an unknown inbox from each Chat tool.
- Open the audit log (`mailroom audit tail`). You should see one row per call with no message text.
- Optional filter check: post `password: hunter2` as a synthetic line in the thread. `list_chat_messages` leaves that message out with no marker, and `get_chat_thread` returns `someWithheld: true` with no thread name. Withheld messages are omitted for the client. Do not use a real secret.

If any result differs, roll back with section 3 and use [Troubleshooting](troubleshooting.md#chat-read-unavailable).

Chat tools read messages without sending or marking them. The integration requests membership scope, and tools do not return membership data.
