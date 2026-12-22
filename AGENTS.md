# Mailroom repository rules

Self-hosted gateway exposing mailboxes to AI assistants over one remote MCP
server. Read `README.md` for the security model before changing behaviour.

## Validation

`pnpm check` runs lint, typecheck, build and tests. All must pass. Tests use fake providers and loopback servers. No test may call a real mailbox or
provider endpoint.

## Invariants: do not weaken without an explicit owner decision

- **Owner-authorised capabilities.** See `docs/security-model.md`. Existing connections/grants and default reconnect stay read-only. Explicit per-inbox upgrades and exact per-agent grants are independent.
- **Bounded writes.** Only structured text draft, text send and label/archive/read-state operations are supported. Active credential, exact grant, local ceiling and actual verified provider scope are all required. Audit intent durably before effect; never automatically retry ambiguous writes.
- **Outlook stays read-only.** Microsoft requests only delegated `Mail.Read`, `User.Read`
  and `offline_access`; `assertMailReadScopes` refuses any token carrying more, at
  consent and at refresh, and `capabilitiesForMicrosoftScopes` maps unknown or extra
  scopes to nothing. Never add application permissions. `GraphClient` exposes only
  `get` and `getBytes`, and `MicrosoftProvider` has no `writes`.
- **Never follow a provider URL.** Cursors pass through clients unsigned. Keep only
  the skip value from `@odata.nextLink` and rebuild the request against the
  configured base URL, or a forged cursor sends the bearer token to any host.
- **Default deny.** All mailbox access goes through `Store.grantedMailboxes`.
  Missing and ungranted mailboxes must return the same error.
- **Provider neutrality.** Nothing under `src/core`, `src/mcp` or `src/http` may
  import from `src/providers/gmail` or `src/providers/microsoft`, or mention their
  concepts. `src/mcp/tools.ts`
  uses `ProviderRegistry` and `MailProvider` only.
- **Fail closed.** Audit before returning content. An invalid filter rule means
  an error, never unfiltered mail.
- **Withheld means gone.** Clients get no id, subject, sender, snippet, attachment
  detail or count: only `someWithheld` on single-message and thread views, because
  counts are a query oracle. Search and reports show nothing. Audit rows hold a count
  and hash any id tied to withheld mail.
- **Biased towards withholding.** A false positive hides mail; a false negative hands
  over a credential. Do not narrow a default rule to fix a false positive; owners tune
  per mailbox.
- **Sanitise order.** Anything that removes text can join its neighbours, so the
  rewrite in `neutralise` stays last.
- **Scan what you return.** Returned text must never exceed `MAX_SCAN_CHARS`, the
  window the filter scans.
- **Wrap email content.** Anything derived from email goes through `wrapUntrusted`.
- **Explicit views.** Client output is built field by field in `src/mcp/views.ts`.
- **Logging.** Use `src/log.ts`, which enforces a field allow-list. `console` is
  linted out everywhere but the owner CLI. Never log tokens, auth headers, message
  content, addresses or queries.
- **Upstream errors.** `ProviderError` messages are fixed strings. Never copy an
  upstream response body into one.
- **Hostile input.** Email is attacker-controlled and the server is one thread:
  anything processing it must be linear or bounded, and must yield between messages.
  No unbounded regexes, and add a timing test for each new pass.

## Extending write capabilities

Any further capability expansion requires an explicit owner decision. Preserve the documented grant/scope/ceiling boundaries, pre-effect auditing and uncertain-completion handling.

## Container

Validate Dockerfile changes with a container build when Docker is available.
Keep bases pinned by digest, run as a non-root user, and write only to `/data`.
Use synthetic data and local providers in development. The operator controls
credentials, mailbox connections, capability upgrades and network exposure.

## Secrets

No secrets in the repo, ever. `config.json`, `.env` and `*.db` stay outside it.
Do not read or print real values while working here.
