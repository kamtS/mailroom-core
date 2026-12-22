import type { Capability } from '../core/capabilities.js';
import type { Connector } from '../providers/connectors.js';
import { verifyImapConnection, type ImapBackendFactory } from '../providers/imap/client.js';
import {
  IMAP_READ_SCOPE,
  encodeImapSecret,
  validateImapCredentials,
  type ImapCredentialsInput,
} from '../providers/imap/config.js';
import type { FlowResult } from '../providers/oauth.js';
import type { MailboxRecord, Store } from '../store/store.js';

function assertSingleProviderForAddress(store: Store, provider: string, address: string): void {
  const existing = store.getMailbox(address.toLowerCase());
  if (existing && existing.provider !== provider) {
    throw new Error(`${address.toLowerCase()} is already connected through ${existing.provider}. Disconnect it first before switching providers.`);
  }
}

/** Identifies the account the owner consented with, then stores its token encrypted. */
export async function registerMailbox(
  store: Store,
  key: Buffer,
  oauthClient: string,
  connector: Connector,
  result: FlowResult,
  upgrade?: { mailboxId: string; capabilities: Capability[] },
): Promise<MailboxRecord> {
  const address = await connector.identify(result);
  if (upgrade && store.getMailbox(upgrade.mailboxId)?.address !== address.toLowerCase()) {
    const connected = store.listMailboxes().some(m => m.provider === connector.provider && m.address === address.toLowerCase());
    if (!connected) await connector.revoke?.(result.refreshToken);
    throw new Error(connected ? `The selected account is a different connected inbox. No connection changed; review its ${connector.label} consent separately.` : 'The selected account does not match the inbox being upgraded.');
  }
  assertSingleProviderForAddress(store, connector.provider, address);
  return store.upsertMailbox(key, { provider: connector.provider, address, oauthClient, refreshToken: result.refreshToken, scopes: result.scopes, capabilities: upgrade?.capabilities });
}

/** Verifies IMAP TLS connectivity and credentials, then stores the app password encrypted (read-only). */
export async function registerImapMailbox(
  store: Store,
  key: Buffer,
  input: ImapCredentialsInput,
  factory?: ImapBackendFactory,
): Promise<MailboxRecord> {
  const creds = validateImapCredentials(input);
  assertSingleProviderForAddress(store, 'imap', creds.address);
  await verifyImapConnection(creds, factory);
  assertSingleProviderForAddress(store, 'imap', creds.address);
  return store.upsertMailbox(key, {
    provider: 'imap',
    address: creds.address,
    oauthClient: `imap:${creds.host}:${creds.port}`,
    refreshToken: encodeImapSecret(creds),
    scopes: [IMAP_READ_SCOPE],
  });
}
