import type { Capability } from '../core/capabilities.js';
import type { CalendarReader } from '../core/calendar.js';
import type { ChatReader } from '../core/chat.js';
import { capabilitiesForScopes } from './gmail/scopes.js';
import type { OAuthClientConfig } from '../config.js';
import { ProviderError, type MailProvider } from '../core/types.js';
import { CalendarClient } from './calendar/client.js';
import { GoogleCalendarProvider } from './calendar/provider.js';
import { ChatClient } from './chat/client.js';
import { GoogleChatProvider } from './chat/provider.js';
import type { MailboxRecord, Store } from '../store/store.js';
import { GmailClient, RefreshingTokenSource } from './gmail/client.js';
import { GOOGLE_ENDPOINTS } from './gmail/oauth.js';
import { GmailProvider } from './gmail/provider.js';
import { defaultImapFactory, type ImapBackendFactory } from './imap/client.js';
import { capabilitiesForImapScopes, decodeImapSecret } from './imap/config.js';
import { ImapProvider } from './imap/provider.js';
import type { EndpointOverrides } from './connectors.js';
import { GraphClient, MicrosoftTokenSource } from './microsoft/client.js';
import { capabilitiesForMicrosoftScopes, microsoftEndpoints } from './microsoft/oauth.js';
import { MicrosoftProvider } from './microsoft/provider.js';

export interface ProviderBackends {
  imap?: ImapBackendFactory;
}

export interface ProviderRegistryDeps extends EndpointOverrides {
  store: Store;
  encryptionKey: Buffer;
  oauthClients: Record<string, OAuthClientConfig>;
  backends?: ProviderBackends;
  sleep?: (ms: number) => Promise<void>;
}

/** Provider-neutral capability resolution from a stored mailbox row. */
export function availableCapabilitiesForMailbox(mailbox: MailboxRecord): Capability[] {
  if (mailbox.provider === 'gmail') return capabilitiesForScopes(mailbox.scopes);
  if (mailbox.provider === 'imap') return capabilitiesForImapScopes(mailbox.scopes);
  if (mailbox.provider === 'microsoft') return capabilitiesForMicrosoftScopes(mailbox.scopes);
  return [];
}

/** Keeps one provider per mailbox so access tokens and label caches survive between requests. */
export class ProviderRegistry {
  private readonly providers = new Map<string, MailProvider>();
  private readonly chatReaders = new Map<string, ChatReader>();
  private readonly calendarReaders = new Map<string, CalendarReader>();

  constructor(private readonly deps: ProviderRegistryDeps) {}

  invalidate(mailboxId: string): void {
    for (const [key, provider] of this.providers.entries()) {
      if (key.startsWith(mailboxId + ':')) {
        this.providers.delete(key);
        if (provider instanceof ImapProvider) void provider.close();
      }
    }
    for (const key of [...this.chatReaders.keys()]) {
      if (key.startsWith(mailboxId + ':')) this.chatReaders.delete(key);
    }
    for (const key of [...this.calendarReaders.keys()]) {
      if (key.startsWith(mailboxId + ':')) this.calendarReaders.delete(key);
    }
  }

  async close(): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const provider of this.providers.values()) {
      if (provider instanceof ImapProvider) closing.push(provider.close());
    }
    this.providers.clear();
    await Promise.allSettled(closing);
  }

  availableCapabilities(mailbox: MailboxRecord): Capability[] {
    return availableCapabilitiesForMailbox(mailbox);
  }

  get(mailbox: MailboxRecord): MailProvider {
    // Keyed by OAuth client too: re-adding a mailbox under another client must not reuse the old one.
    const cacheKey = `${mailbox.id}:${mailbox.oauthClient}:${mailbox.config.credentialVersion ?? 'legacy'}:${mailbox.scopes.join(' ')}`;
    const existing = this.providers.get(cacheKey);
    if (existing) return existing;
    const { store, encryptionKey } = this.deps;
    // Close any superseded provider entry for this mailbox before constructing a replacement.
    this.invalidate(mailbox.id);
    if (mailbox.provider === 'imap') {
      const creds = decodeImapSecret(store.getRefreshToken(encryptionKey, mailbox.id));
      const factory = this.deps.backends?.imap ?? defaultImapFactory;
      const provider = new ImapProvider(factory(creds), mailbox.address);
      this.providers.set(cacheKey, provider);
      return provider;
    }
    if (mailbox.provider !== 'gmail' && mailbox.provider !== 'microsoft') throw new Error('Unsupported mail provider.');
    const client = this.deps.oauthClients[mailbox.oauthClient];
    if (!client) throw new Error('This mailbox names an OAuth client that is not configured.');
    // A client of the other provider would send this mailbox's token to the wrong token endpoint.
    if ((client.provider ?? 'gmail') !== mailbox.provider) throw new Error('Unsupported mail provider.');
    const currentConnection = (): MailboxRecord => {
      const current = store.getMailbox(mailbox.id);
      if (!current || current.oauthClient !== mailbox.oauthClient || current.config.credentialVersion !== mailbox.config.credentialVersion) throw new ProviderError('auth_expired', 'Mailbox connection changed during token preparation.');
      return current;
    };
    if (mailbox.provider === 'microsoft') {
      const endpoints = this.deps.microsoftEndpoints ?? microsoftEndpoints(client.tenant);
      const tokens = new MicrosoftTokenSource({
        tokenUrl: endpoints.tokenUrl,
        client,
        getRefreshToken: () => { currentConnection(); return store.getRefreshToken(encryptionKey, mailbox.id); },
        onRotated: (token) => { currentConnection(); store.setRefreshToken(encryptionKey, mailbox.id, token); },
      });
      const provider = new MicrosoftProvider(new GraphClient({ baseUrl: endpoints.graphBaseUrl, tokens, sleep: this.deps.sleep }));
      this.providers.set(cacheKey, provider);
      return provider;
    }
    const endpoints = this.deps.endpoints ?? GOOGLE_ENDPOINTS;
    const tokens = new RefreshingTokenSource({
      tokenUrl: endpoints.tokenUrl,
      client,
      getRefreshToken: () => { currentConnection(); return store.getRefreshToken(encryptionKey, mailbox.id); },
      expectedScopes: () => currentConnection().scopes,
      onScopes: (scopes) => { currentConnection(); store.setMailboxScopes(mailbox.id, scopes); },
      onRotated: (token) => { currentConnection(); store.setRefreshToken(encryptionKey, mailbox.id, token); },
    });
    const provider = new GmailProvider(new GmailClient({ baseUrl: endpoints.apiBaseUrl, tokens, sleep: this.deps.sleep }), mailbox.address);
    this.providers.set(cacheKey, provider);
    return provider;
  }

  /** Token source for a Google mailbox's secondary APIs (Chat, Calendar). */
  private googleTokens(mailbox: MailboxRecord, unsupported: string): RefreshingTokenSource {
    if (mailbox.provider !== 'gmail') throw new ProviderError('unsupported', unsupported);
    const { store, encryptionKey } = this.deps;
    const client = this.deps.oauthClients[mailbox.oauthClient];
    if (!client || (client.provider ?? 'gmail') !== 'gmail') throw new ProviderError('unsupported', unsupported);
    const endpoints = this.deps.endpoints ?? GOOGLE_ENDPOINTS;
    const currentConnection = (): MailboxRecord => {
      const current = store.getMailbox(mailbox.id);
      if (!current || current.oauthClient !== mailbox.oauthClient || current.config.credentialVersion !== mailbox.config.credentialVersion) {
        throw new ProviderError('auth_expired', 'Mailbox connection changed during token preparation.');
      }
      return current;
    };
    return new RefreshingTokenSource({
      tokenUrl: endpoints.tokenUrl,
      client,
      getRefreshToken: () => { currentConnection(); return store.getRefreshToken(encryptionKey, mailbox.id); },
      expectedScopes: () => currentConnection().scopes,
      onScopes: (scopes) => { currentConnection(); store.setMailboxScopes(mailbox.id, scopes); },
      onRotated: (token) => { currentConnection(); store.setRefreshToken(encryptionKey, mailbox.id, token); },
    });
  }

  /** Read-only Google Chat for a Gmail mailbox that consented to chat_read. */
  getChat(mailbox: MailboxRecord): ChatReader {
    const cacheKey = `${mailbox.id}:${mailbox.oauthClient}:${mailbox.config.credentialVersion ?? 'legacy'}:${mailbox.scopes.join(' ')}:chat`;
    const existing = this.chatReaders.get(cacheKey);
    if (existing) return existing;
    const tokens = this.googleTokens(mailbox, 'Chat read is only available on Google mailboxes.');
    const endpoints = this.deps.endpoints ?? GOOGLE_ENDPOINTS;
    const reader = new GoogleChatProvider(new ChatClient({ baseUrl: endpoints.chatApiBaseUrl, tokens, sleep: this.deps.sleep }), tokens);
    this.chatReaders.set(cacheKey, reader);
    return reader;
  }

  /** Read-only Google Calendar for a Gmail mailbox that consented to calendar_read. */
  getCalendar(mailbox: MailboxRecord): CalendarReader {
    const cacheKey = `${mailbox.id}:${mailbox.oauthClient}:${mailbox.config.credentialVersion ?? 'legacy'}:${mailbox.scopes.join(' ')}:calendar`;
    const existing = this.calendarReaders.get(cacheKey);
    if (existing) return existing;
    const tokens = this.googleTokens(mailbox, 'Calendar read is only available on Google mailboxes.');
    const endpoints = this.deps.endpoints ?? GOOGLE_ENDPOINTS;
    const reader = new GoogleCalendarProvider(new CalendarClient({ baseUrl: endpoints.calendarApiBaseUrl, tokens, sleep: this.deps.sleep }), tokens);
    this.calendarReaders.set(cacheKey, reader);
    return reader;
  }
}
