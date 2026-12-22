import type { OAuthClientConfig } from '../../config.js';
import type { Capability } from '../../core/capabilities.js';
import { ProviderError } from '../../core/types.js';
import { postToken, type FlowResult, type OAuthProfile } from '../oauth.js';

export const GRAPH_RESOURCE = 'https://graph.microsoft.com/';
export const MAIL_READ_SCOPE = 'Mail.Read';
/** `/me` needs this to learn which account consented. It reads no mail. */
export const USER_READ_SCOPE = 'User.Read';

/** The only scopes requested. Anything wider is refused, never just left unused. */
const REQUESTED_SCOPES = `${GRAPH_RESOURCE}${MAIL_READ_SCOPE} ${GRAPH_RESOURCE}${USER_READ_SCOPE} offline_access`;

const PERMITTED_SCOPES = new Set([MAIL_READ_SCOPE, USER_READ_SCOPE, 'openid', 'profile', 'email', 'offline_access'].map((scope) => scope.toLowerCase()));

export interface MicrosoftEndpoints {
  authUrl: string;
  tokenUrl: string;
  graphBaseUrl: string;
}

export function microsoftEndpoints(tenant = 'common'): MicrosoftEndpoints {
  const authority = `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0`;
  return { authUrl: `${authority}/authorize`, tokenUrl: `${authority}/token`, graphBaseUrl: 'https://graph.microsoft.com' };
}

function shortName(scope: string): string {
  return (scope.toLowerCase().startsWith(GRAPH_RESOURCE) ? scope.slice(GRAPH_RESOURCE.length) : scope).toLowerCase();
}

/** Outlook is read-only in this version: no write scope is ever requested. */
export const MICROSOFT_CAPABILITIES: readonly Capability[] = ['read'];

/** The stored-row view of `assertMailReadScopes`: unknown or extra scopes fail closed to nothing. */
export function capabilitiesForMicrosoftScopes(scopes: readonly string[]): Capability[] {
  const names = scopes.map(shortName);
  if (!names.includes(MAIL_READ_SCOPE.toLowerCase()) || names.some((name) => !PERMITTED_SCOPES.has(name))) return [];
  return ['read'];
}

/**
 * Read-only is enforced by Microsoft through the token's scope. Consent is
 * incremental, so a token can carry more than was asked for: check what came back.
 */
export function assertMailReadScopes(granted: string): string[] {
  const scopes = granted.split(/\s+/).filter(Boolean);
  const names = scopes.map(shortName);
  if (!names.includes(MAIL_READ_SCOPE.toLowerCase())) {
    throw new ProviderError('scope_violation', 'Microsoft did not grant the Mail.Read permission. Grant it on the consent screen and retry.');
  }
  if (names.some((name) => !PERMITTED_SCOPES.has(name))) {
    throw new ProviderError('scope_violation', 'Token carries scopes wider than read-only.');
  }
  return scopes;
}

/** A public client must not present a secret, and a confidential one must. */
export function clientParams(client: OAuthClientConfig): Record<string, string> {
  return client.clientSecret ? { client_id: client.clientId, client_secret: client.clientSecret } : { client_id: client.clientId };
}

export function refreshParams(client: OAuthClientConfig): Record<string, string> {
  return { ...clientParams(client), scope: REQUESTED_SCOPES };
}

export function microsoftProfile(client: OAuthClientConfig, endpoints: MicrosoftEndpoints = microsoftEndpoints(client.tenant), defaultLoginHint?: string): OAuthProfile {
  return {
    label: 'Microsoft',
    // The Entra portal accepts http://localhost for desktop clients and ignores its port.
    loopbackHost: 'localhost',
    authUrl(pending, redirectUri, loginHint) {
      const url = new URL(endpoints.authUrl);
      const hint = loginHint ?? defaultLoginHint;
      const params: Record<string, string> = {
        client_id: client.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        response_mode: 'query',
        scope: REQUESTED_SCOPES,
        // Not prompt=consent: that would ask a user in an admin-consent tenant for what they cannot grant.
        prompt: 'select_account',
        state: pending.state,
        code_challenge: pending.challenge,
        code_challenge_method: 'S256',
      };
      if (hint) params.login_hint = hint;
      for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
      return url.toString();
    },
    async exchange(code, redirectUri, verifier): Promise<FlowResult> {
      const { status, body } = await postToken(endpoints.tokenUrl, {
        ...clientParams(client),
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        scope: REQUESTED_SCOPES,
      });
      if (status !== 200 || !body.access_token) throw new Error(`Microsoft token exchange failed (HTTP ${status}).`);
      // Microsoft has no revocation endpoint for this, so a refused token is simply never stored.
      const scopes = assertMailReadScopes(body.scope ?? '');
      if (!body.refresh_token) throw new Error('Microsoft returned no refresh token. Check the app allows offline_access and retry.');
      return { refreshToken: body.refresh_token, accessToken: body.access_token, expiresIn: body.expires_in ?? 3600, scopes };
    },
  };
}
