import type { Capability } from '../../core/capabilities.js';
import { ProviderError } from '../../core/types.js';
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_COMPOSE_SCOPE = 'https://www.googleapis.com/auth/gmail.compose';
export const GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const CHAT_SPACES_READONLY_SCOPE = 'https://www.googleapis.com/auth/chat.spaces.readonly';
export const CHAT_MESSAGES_READONLY_SCOPE = 'https://www.googleapis.com/auth/chat.messages.readonly';
export const CHAT_MEMBERSHIPS_READONLY_SCOPE = 'https://www.googleapis.com/auth/chat.memberships.readonly';
export const CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const CHAT_READ_SCOPES = [CHAT_SPACES_READONLY_SCOPE, CHAT_MESSAGES_READONLY_SCOPE, CHAT_MEMBERSHIPS_READONLY_SCOPE];
const KNOWN = [GMAIL_READONLY_SCOPE, GMAIL_COMPOSE_SCOPE, GMAIL_MODIFY_SCOPE, GMAIL_SEND_SCOPE, ...CHAT_READ_SCOPES, CALENDAR_READONLY_SCOPE];
const IDENTITY = new Set(['openid', 'email', 'profile', 'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile']);
export function scopesForCapabilities(capabilities: readonly Capability[]): string[] {
  // Read access is required to identify the account and filter targeted writes.
  return [GMAIL_READONLY_SCOPE, ...(capabilities.includes('chat_read') ? CHAT_READ_SCOPES : []), ...(capabilities.includes('calendar_read') ? [CALENDAR_READONLY_SCOPE] : []), ...(capabilities.includes('organize') ? [GMAIL_MODIFY_SCOPE] : []), ...(capabilities.includes('draft') ? [GMAIL_COMPOSE_SCOPE] : []), ...(capabilities.includes('send') ? [GMAIL_SEND_SCOPE] : [])];
}
export function capabilitiesForScopes(scopes: readonly string[]): Capability[] {
  if (scopes.some(s => !KNOWN.includes(s) && !IDENTITY.has(s))) return [];
  const modify = scopes.includes(GMAIL_MODIFY_SCOPE);
  if (!modify && !scopes.includes(GMAIL_READONLY_SCOPE)) return [];
  return ['read', ...(CHAT_READ_SCOPES.every(scope => scopes.includes(scope)) ? ['chat_read'] as const : []), ...(scopes.includes(CALENDAR_READONLY_SCOPE) ? ['calendar_read'] as const : []), ...(modify ? ['organize'] as const : []), ...(modify || scopes.includes(GMAIL_COMPOSE_SCOPE) ? ['draft'] as const : []), ...(modify || scopes.includes(GMAIL_COMPOSE_SCOPE) || scopes.includes(GMAIL_SEND_SCOPE) ? ['send'] as const : [])];
}
/** Refuse unknown/full scopes and any expansion outside this explicit consent attempt. */
export function validateScopes(value: string, expected: readonly string[], consent = false): string[] {
  const scopes = value.split(/\s+/).filter(Boolean);
  if (!capabilitiesForScopes(scopes).includes('read') || scopes.some(s => !IDENTITY.has(s) && !expected.includes(s)) || (consent && expected.some(s => !scopes.includes(s)))) {
    throw new ProviderError('scope_violation', 'Provider scopes do not match the approved connection. Reconnect explicitly.');
  }
  return scopes;
}
