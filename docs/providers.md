# Mailbox providers

## IMAP over TLS

Mailroom supports standard IMAP mailboxes read-only (`provider: "imap"`). Connect via the owner dashboard (**+ Connect inbox → IMAP**) or the owner CLI:

```sh
mailroom mailbox add --provider imap --host imap.example.com --username you@example.com
# Prompts for the app password on stdin (never passed as a CLI argument).
```

- **Transport security.** Implicit TLS on port 993 is the default. Use `--starttls` for a server requiring STARTTLS, usually on port 143. Mailroom stops if TLS cannot be established.
- **Read-only boundary.** IMAP app passwords can permit mailbox-wide access. Mailroom enforces read-only access by opening every folder exclusively with `EXAMINE` (`readOnly: true`), fetching with `BODY.PEEK`, omitting `MailProvider.writes`, and verifying `imap:read` scope only. On Mailcow, create a dedicated **App Password with `imap_access` only** (leave `smtp_access` unchecked) so the mail server itself blocks sending.
- **Embedded mail and filtering.** Junk and Trash folders (by `SPECIAL-USE` and common names) are excluded from search and totals. Raw `message/rfc822` / `.eml` attachments are never downloadable; their headers and bodies are parsed recursively with strict depth/size bounds and passed through the sensitive-mail filter alongside the outer message.
- **Verification limit.** Verified with a live Mailcow mailbox for this release; automated tests run offline against an in-memory fake IMAP backend (`test/helpers/fake-imap.ts`). Gmail over IMAP and other servers remain unverified.

## Gmail OAuth setup

You need an OAuth client in a Google Cloud project you control.

1. In the [Cloud console](https://console.cloud.google.com/), create a project.
2. Under **APIs & Services > Library**, enable the **Gmail API**.
3. Under **Google Auth Platform > Audience**, choose the user type:
   - **Workspace mailbox: Internal.** Only users in that org can consent, there is
     no verification step and no unverified warning. The project must belong to that
     Workspace org.
   - **Consumer Gmail: External, then publish it (In production).** Do not stay in
     **Testing**: refresh tokens for sensitive scopes expire there after seven days, and
     mailboxes would silently stop working.
4. Under **Data Access**, add `https://www.googleapis.com/auth/gmail.readonly` for default read access. Optional upgrades use additional [Gmail scopes](reference.md#capability-api-and-provider-scopes).
5. Under **Clients**, create an OAuth client of type **Desktop app**. Desktop clients
   allow the random loopback port `mailbox add` uses.
6. Put the ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

**The unverified warning.** With an External app in production and no Google
verification, consent shows “Google hasn't verified this app”. That is expected for
your own project. Check that the consent screen names the OAuth app you created before continuing.

Google treats `gmail.readonly` as a restricted scope. Verification requirements depend on how you make the OAuth app available.

**Several Workspace orgs.** Each org may need its own Internal project. Define named
clients in `config.json` in `MAILROOM_HOME` (mode 600, outside this repo), then pick
one with `mailroom mailbox add --oauth-client acme`:

```json
{
  "oauthClients": {
    "default": { "clientId": "...", "clientSecret": "..." },
    "acme": { "clientId": "...", "clientSecret": "..." }
  }
}
```

Environment variables, if set, fill the `default` slot.

## Microsoft Entra setup

Outlook read is experimental. Tests use a synthetic Microsoft Graph server.

You need an app registration in a Microsoft Entra tenant you control. Mailroom uses a
public client with PKCE, so there is no client secret to store or expire.

1. In the [Entra admin centre](https://entra.microsoft.com/), open **App registrations
   > New registration**.
2. Choose who can sign in:
   - **Accounts in this organizational directory only** for one Microsoft 365 tenant.
     Set `tenant` to that tenant's id or domain.
   - **Any Entra directory and personal Microsoft accounts** to connect several tenants
     and outlook.com from one app. Leave `tenant` unset, which uses `common`.
3. Under **Authentication**, add the platform **Mobile and desktop applications** with
   the custom redirect URI `http://localhost/callback`. Microsoft ignores the port.
4. Under **API permissions**, add the Microsoft Graph **delegated** permissions
   `Mail.Read` and `User.Read`. Add no application permissions: they would reach every
   mailbox in the tenant.
5. Copy the **Application (client) ID**. It goes in `config.json`, or in
   `MICROSOFT_CLIENT_ID` and `MICROSOFT_TENANT_ID`, which fill a client named `microsoft`:

```json
{
  "oauthClients": {
    "microsoft": { "provider": "microsoft", "clientId": "...", "tenant": "contoso.com" }
  }
}
```

Then run `mailroom mailbox add --provider outlook --headless` (`--provider graph` is the
same; it defaults to the client named `microsoft`), or use **+ Connect inbox > Outlook**
on the dashboard. Pick another client by name with `--oauth-client`, as for Workspace
orgs above. Outlook inboxes are read-only: `--capabilities` other than `read` and
`mailbox upgrade` are refused.

**Company mailboxes.** Many tenants block users from consenting to `Mail.Read`. An
administrator must then approve the app for the tenant, and may need to check company
policy on assistants reading work mail. Approval through **Grant admin consent** covers
the permission for all users, but each mailbox still has to sign in itself: Mailroom
only ever holds the access of the account that signed in.

**Token life.** Microsoft refresh tokens rotate on use and lapse after about 90 days
idle. Tenant sign-in policy can end them sooner, so a mailbox may need reconnecting.

**Limits.** Graph allows four concurrent requests per mailbox, which Mailroom holds to.
`inbox_report` makes one request per message, so a report examines fewer messages
than on Gmail within its time budget. Its folder counts cover top-level folders only,
and it has no thread count. Link attachments, such as OneDrive shares, are not listed, nor are embedded messages,
whose text is in the message body. A message holding more than 20 embedded items reads as not found. A thread stops at
200 messages and caps extra attachment and embedded-item fetches at 100 requests. A
thread missing any message for any of these reasons sets `someWithheld`. For personal
Microsoft accounts where Graph leaves `mail` empty, Mailroom falls back to
`userPrincipalName` (the primary sign-in alias) and rejects synthetic `#EXT#` or
`live.com#` principal names; if a non-Outlook sign-in alias collides with an existing
Gmail mailbox, set an Outlook address as the Microsoft account's primary alias.
