import type { OAuthClientConfig } from '../../config.js';
import type { Capability } from '../../core/capabilities.js';
import { ProviderError } from '../../core/types.js';
import { loopbackFlow, manualFlow, postToken, type FlowResult, type OAuthProfile } from '../oauth.js';
import { GMAIL_READONLY_SCOPE, scopesForCapabilities, validateScopes } from './scopes.js';

export { codeFromPastedInput, newPendingAuth, postToken, type FlowResult, type TokenResponse } from '../oauth.js';
export { GMAIL_READONLY_SCOPE } from './scopes.js';

export interface GoogleEndpoints {
  authUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  apiBaseUrl: string;
  chatApiBaseUrl: string;
  calendarApiBaseUrl: string;
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
  apiBaseUrl: 'https://gmail.googleapis.com',
  chatApiBaseUrl: 'https://chat.googleapis.com',
  calendarApiBaseUrl: 'https://www.googleapis.com',
};

const IDENTITY_SCOPES = new Set(['openid', 'email', 'profile', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile']);

/**
 * Read-only is enforced by Google through the token's scope, so a token with
 * any wider scope is refused rather than trusted to be used carefully.
 */
export function assertReadOnlyScopes(granted: string): string[] {
  const scopes = granted.split(/\s+/).filter(Boolean);
  if (!scopes.includes(GMAIL_READONLY_SCOPE)) {
    throw new ProviderError('scope_violation', 'Google did not grant the gmail.readonly scope. Grant it on the consent screen and retry.');
  }
  const extra = scopes.filter((scope) => scope !== GMAIL_READONLY_SCOPE && !IDENTITY_SCOPES.has(scope));
  if (extra.length > 0) {
    throw new ProviderError('scope_violation', 'Token carries scopes wider than read-only.');
  }
  return scopes;
}

export function buildAuthUrl(input: {
  authUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  capabilities?: Capability[];
  loginHint?: string;
}): string {
  const url = new URL(input.authUrl);
  const params: Record<string, string> = {
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    scope: scopesForCapabilities(input.capabilities ?? ['read']).join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: 'S256',
  };
  if (input.loginHint) params.login_hint = input.loginHint;
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

export interface FlowOptions {
  client: OAuthClientConfig;
  endpoints?: GoogleEndpoints;
  onAuthUrl: (url: string) => void;
  loginHint?: string;
  timeoutMs?: number;
  capabilities?: Capability[];
}

/** Best effort: a token we refuse to keep should not stay live at Google either. */
export async function revokeToken(revokeUrl: string, token: string): Promise<void> {
  await fetch(revokeUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => undefined);
}

export async function exchangeCode(input: {
  client: OAuthClientConfig;
  endpoints: GoogleEndpoints;
  code: string;
  redirectUri: string;
  verifier: string;
  capabilities?: Capability[];
}): Promise<FlowResult> {
  const { status, body } = await postToken(input.endpoints.tokenUrl, {
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.client.clientId,
    client_secret: input.client.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
  });
  if (status !== 200 || !body.access_token) throw new Error(`Google token exchange failed (HTTP ${status}).`);
  let scopes: string[];
  const expected = scopesForCapabilities(input.capabilities ?? ['read']);
  try {
    scopes = validateScopes(body.scope ?? '', expected, true);
  } catch (err) {
    // Revocation can invalidate the existing account grant too. A partially
    // approved, known subset is rejected locally without disrupting that grant.
    const received = (body.scope ?? '').split(/\s+/).filter(Boolean);
    if (!received.length || received.some(scope => !expected.includes(scope) && !IDENTITY_SCOPES.has(scope))) {
      await revokeToken(input.endpoints.revokeUrl, body.refresh_token ?? body.access_token);
    }
    throw err;
  }
  if (!body.refresh_token) throw new Error('Google returned no refresh token. Check the OAuth client is a Desktop app and retry.');
  return { refreshToken: body.refresh_token, accessToken: body.access_token, expiresIn: body.expires_in ?? 3600, scopes };
}

export function googleProfile(client: OAuthClientConfig, endpoints: GoogleEndpoints = GOOGLE_ENDPOINTS, defaultLoginHint?: string, capabilities?: Capability[]): OAuthProfile {
  return {
    label: 'Google',
    loopbackHost: '127.0.0.1',
    authUrl: (pending, redirectUri, loginHint) =>
      buildAuthUrl({ authUrl: endpoints.authUrl, clientId: client.clientId, redirectUri, state: pending.state, codeChallenge: pending.challenge, capabilities, loginHint: loginHint ?? defaultLoginHint }),
    exchange: (code, redirectUri, verifier) => exchangeCode({ client, endpoints, code, redirectUri, verifier, capabilities }),
  };
}

/** Installed-app flow: a one-shot listener on 127.0.0.1, PKCE (S256) and a state check. */
export function runLoopbackFlow(options: FlowOptions): Promise<FlowResult> {
  return loopbackFlow(googleProfile(options.client, options.endpoints, options.loginHint, options.capabilities), options);
}

/** For a server with no local browser; see `manualFlow`. */
export function runManualFlow(options: FlowOptions & { readInput: () => Promise<string> }): Promise<FlowResult> {
  return manualFlow(googleProfile(options.client, options.endpoints, options.loginHint, options.capabilities), options);
}
