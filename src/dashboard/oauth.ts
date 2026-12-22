import { randomInt } from 'node:crypto';
import type { Capability } from '../core/capabilities.js';
import type { Connector } from '../providers/connectors.js';
import { newPendingAuth, type FlowResult } from '../providers/oauth.js';
import { equal } from './owner.js';

/** Desktop OAuth deliberately uses manual loopback handoff, never an invented web callback. */
export function beginConnection(connector: Connector, loginHint?: string, capabilities: Capability[] = ['read']): { url: string; finish(input: string): Promise<FlowResult> } {
  const pending = newPendingAuth();
  const profile = connector.profile(loginHint, capabilities);
  const redirectUri = `http://${profile.loopbackHost}:${49152 + randomInt(16384)}/callback`;
  let used = false;
  return {
    url: profile.authUrl(pending, redirectUri),
    async finish(input) {
      if (used) throw new Error('Connection already used.');
      used = true;
      const url = new URL(input);
      if (url.origin + url.pathname !== redirectUri || url.username || url.password || url.hash || url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('code').length !== 1 || !equal(url.searchParams.get('state') ?? '', pending.state) || url.searchParams.has('error')) throw new Error('Invalid callback.');
      return profile.exchange(url.searchParams.get('code')!, redirectUri, pending.verifier);
    },
  };
}
