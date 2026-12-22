import type { OAuthClientConfig, OAuthProvider } from '../config.js';
import type { Capability } from '../core/capabilities.js';
import { GmailClient } from './gmail/client.js';
import { GOOGLE_ENDPOINTS, googleProfile, revokeToken, type GoogleEndpoints } from './gmail/oauth.js';
import { GmailProvider } from './gmail/provider.js';
import { GraphClient } from './microsoft/client.js';
import { MICROSOFT_CAPABILITIES, microsoftEndpoints, microsoftProfile, type MicrosoftEndpoints } from './microsoft/oauth.js';
import { MicrosoftProvider } from './microsoft/provider.js';
import type { AccessTokenSource, FlowResult, OAuthProfile } from './oauth.js';

/** Test seams; production uses the real provider endpoints. */
export interface EndpointOverrides {
  endpoints?: GoogleEndpoints;
  microsoftEndpoints?: MicrosoftEndpoints;
}

/** One OAuth client's route to its provider: sign-in and identity. Mail access lives in the registry. */
export interface Connector {
  provider: OAuthProvider;
  /** Shown to the owner, for example "Google". */
  label: string;
  /** Capabilities this provider can be asked to consent to. Anything else is refused before sign-in. */
  consentable: readonly Capability[];
  profile(loginHint?: string, capabilities?: Capability[]): OAuthProfile;
  /** The address of the account that consented. */
  identify(result: FlowResult): Promise<string>;
  /** Best effort. Absent where the provider has no revocation endpoint. */
  revoke?(token: string): Promise<void>;
}

export class UnsupportedCapabilityError extends Error {
  override name = 'UnsupportedCapabilityError';
}

function staticToken(result: FlowResult): AccessTokenSource {
  return { getAccessToken: async () => result.accessToken, invalidate: () => undefined };
}

export function providerOf(client: OAuthClientConfig): OAuthProvider {
  return client.provider ?? 'gmail';
}

export function connectorFor(client: OAuthClientConfig, overrides: EndpointOverrides = {}): Connector {
  if (providerOf(client) === 'microsoft') {
    const endpoints = overrides.microsoftEndpoints ?? microsoftEndpoints(client.tenant);
    return {
      provider: 'microsoft',
      label: 'Microsoft',
      consentable: MICROSOFT_CAPABILITIES,
      profile: (loginHint, capabilities) => {
        if (capabilities?.some((capability) => !MICROSOFT_CAPABILITIES.includes(capability))) {
          throw new UnsupportedCapabilityError('Outlook mailboxes are read-only in this version.');
        }
        return microsoftProfile(client, endpoints, loginHint);
      },
      identify: (result) => new MicrosoftProvider(new GraphClient({ baseUrl: endpoints.graphBaseUrl, tokens: staticToken(result) })).getAccountAddress(),
    };
  }
  const endpoints = overrides.endpoints ?? GOOGLE_ENDPOINTS;
  return {
    provider: 'gmail',
    label: 'Google',
    consentable: ['read', 'chat_read', 'calendar_read', 'organize', 'draft', 'send'],
    profile: (loginHint, capabilities) => googleProfile(client, endpoints, loginHint, capabilities),
    identify: (result) => new GmailProvider(new GmailClient({ baseUrl: endpoints.apiBaseUrl, tokens: staticToken(result) })).getAccountAddress(),
    revoke: (token) => revokeToken(endpoints.revokeUrl, token),
  };
}
