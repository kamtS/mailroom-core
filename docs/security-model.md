# Security model

## Controls

- **Independent authority gates.** Active credential + exact `(client, mailbox, capability)` grant + local inbox ceiling + implemented operation + actual verified OAuth scopes. Broader provider consent never grants agents write authority. Missing and ungranted inboxes produce the same error. Revocation and ceiling are checked fresh before writes after asynchronous preparation.
- **Explicit upgrade only.** Defaults and existing read grants stay read-only. Default reconnect requests readonly scopes, removes write grants and write availability atomically, and never expands existing authority. Explicit per-inbox reconsent selects the new ceiling, removes grants outside it and adds no grants. Known requested scopes are validated at consent; refresh rejects scope expansion, unknown scopes and missing read scope. A valid downscope is persisted and operations lacking actual scopes fail closed.
- **Bounded writes.** Separate draft, organise and send tools, no raw requests, arbitrary headers, attachments, trash or permanent delete. Targeted organisation fetches and filters the message first; missing and withheld targets are indistinguishable. A write-only assistant gets a local receipt, not message content or provider ids.
- **Durable write intent.** SQLite reserves a client/inbox/capability/request-id and payload hash and records audit intent before effect. Failure prevents the provider call. Outcomes are audited afterwards. Identical replay returns the saved receipt; changed-payload reuse is refused. A crash or failed outcome audit leaves an uncertain record. Mailroom avoids automatic retries after provider errors and network failures. An uncertain result requires human reconciliation; a new identifier can duplicate a remote effect. This is local replay protection, not provider exactly-once delivery or rollback.
- **Send policy.** Each assistant defaults to 60 send attempts in a rolling hour, counted across all inboxes from the durable intent records. Attempts with a failed or uncertain outcome count. A replay returns the stored receipt and uses no quota. An optional list of exact, case-insensitive domains applies to every To, Cc and Bcc recipient; subdomains need their own entry and an empty list allows all domains. A refusal happens before the provider call and is audited. Set both in the assistant's **Mail policy** in the owner dashboard.
- **Outlook (experimental) is read-only, enforced by Microsoft.** Outlook requests only delegated `Mail.Read`, plus `User.Read` to learn the account address and `offline_access` for a refresh token. A token carrying anything wider, or any unknown scope, is refused at consent and at every refresh, and a stored row with such scopes maps to no capability. `GraphClient` only has GET. Outlook does not implement `MailProvider.writes`, so draft, organise and send are unavailable on it.
- **Client tokens.** Random 256-bit tokens, shown once, stored as SHA-256 hashes,
  compared in constant time, checked against the database on every request so
  revocation is immediate. The server refuses to start with no active client.
- **Encryption at rest.** Provider refresh tokens use AES-256-GCM, bound to their
  mailbox row. The server refuses to start if `MAILROOM_ENCRYPTION_KEY` is missing,
  weak, or not the key the database was initialised with.
- **Sensitive-mail filter.** Default on per mailbox and biased towards withholding.
  Password resets, one-time codes, security alerts, and banking and identity mail
  are withheld after fetching, judged on the message, any embedded message, and
  `From:` or `Subject:` lines quoted in a forward. Search and reports show no sign of
  them. `get_message`, `get_thread` and `get_attachment` carry only a `someWithheld`
  boolean, because a count would let a client learn what mail exists by probing with
  queries. Attachments of withheld messages are refused. Tune with `mailroom rules`.
- **Attachment size.** Up to 25 MiB (26,214,400 bytes), the usual email sending limit. Lower it with
  `MAILROOM_ATTACHMENT_MAX_BYTES`. Files over 5 MiB are handled one at a time, because base64 encoding
  a 25 MiB file briefly needs about 500 MB of memory. Give the server 1 GB to use the full limit. Many
  assistants cannot take a base64 result that large, whatever Mailroom allows.
- **Attachment scanning.** Attachments are classified by decoding them, not by the
  type the sender declared. Anything that decodes as text is scanned with the subject
  and body rules, and refused if it matches.
- **Binary attachments.** Content that does not decode as text cannot be scanned. New
  assistants get its filename, type and size with a withheld note, and no bytes. The
  owner can allow base64 downloads per assistant in **Mail policy**. Upgrading from a
  version without this setting keeps downloads allowed for assistants that already exist.
- **Untrusted content marking.** All email-derived content sits inside a marked
  block with a per-response random boundary, and every `<` inside it is JSON-escaped,
  so content cannot contain a tag. HTML is reduced to text. Remote images, tracking
  parameters, inline-styled hidden text and invisible Unicode are removed.
- **Audit log.** Every tool call records time, client, mailbox, tool, query, returned
  message ids, blocked count and outcome, never content. Ids tied to withheld mail are
  stored as a hash. The row is written before content is returned, so a failing audit
  log means no content leaves.
- **HTTP.** Binds 127.0.0.1 by default and refuses a public bind unless told
  otherwise. Host checks, refusal of any browser `Origin` on MCP (there is no CORS), request
  size limit, per-client rate limit, and JSON-RPC batches refused so one request stays
  one rate-limited call.
- **Hostile input.** Sanitising is linear and capped at twice the scan window, and
  work yields between messages, so processing each message has a bounded cost.

## Limits

- **Read-only does not stop exfiltration.** An assistant that can read your mail and
  also send a message, open a URL or call another tool can pass on what it read.
  Prompt injection in an email is the realistic way that gets triggered. Marking
  content as untrusted lowers the odds but is advice to the model, not enforcement.
  Limit what else a connected assistant can do.
- **Your mail goes to the model provider.** Whatever a tool returns is sent to the
  provider behind that client and falls under its data terms. Choose per client.
- **The filter is a heuristic.** It is a safety net and will miss things. In
  particular:
  - **Outlook embedded mail is read one level deep.** A message attached to a message
    is judged with the outer one and its body joins the outer body. Anything nested
    deeper, and attached `.eml` files, are not judged and are never offered to clients.
  - **Allowed binary downloads are not scanned.** For an assistant allowed to download
    them, content that cannot be decoded as text (PDFs, images, Office files, ZIPs) is
    returned as base64 if its message passed the filter. Only the filename and the parent
    message are checked. A bank statement PDF from an unknown sender, with a neutral
    filename, gets through. If that matters, set the assistant to **Withhold bytes**.
  - False positives are expected and accepted: ordinary mail mentioning a code near
    digits, or a sign-in, is withheld. Tune with `mailroom rules`.
  - It covers English plus a few common translations. Tune it for your banks.
  - Sender rules read the `From` header, which is not proof of origin.
  - Withheld mail cannot be counted, but it can leave traces: a `next_cursor` after a
    very long run of withheld mail, response timing, and `someWithheld` on an id the
    client already holds.
  - `inbox_report` sees no subject or body, so only sender-based rules apply. An
    ordinary sender of codes still shows up by address and count unless you omit
    senders for that mailbox.
- **Hiding is only detected in inline styles.** Text hidden by a class in a `<style>`
  block stays visible to the model, as does near-white text. Text in a `text/plain`
  part is treated as what a reader sees.
- **The grant is coarse.** A client with `read` sees all unfiltered mail in that
  mailbox. Grants apply at inbox level.
- **The key and the database are one compromise.** Anyone holding both can use the
  refresh tokens. Rotating the key is not implemented: to change it, re-initialise
  and re-add mailboxes.
- **The audit log is for accountability, not tamper-proofing,** and search queries in
  it can themselves be revealing. It lives in the same database and is not pruned.
- **Request rate limits** are in memory. MCP limits requests per authenticated client.
  Owner sign-in limits attempts per client IP and across all clients. The hourly send
  cap is separate: it is counted from the database and survives restarts.
