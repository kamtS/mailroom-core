import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { canonicalIp } from '../http/client-ip.js';

export const OWNER_SESSION_MS = 8 * 60 * 60 * 1000;
export function ownerHash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
export function equal(a: string, b: string): boolean {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function newOwnerCredential(): { token: string; hash: string } {
  const token = `mro_${randomBytes(32).toString('base64url')}`;
  return { token, hash: ownerHash(token) };
}
/** `origin` is the primary; `origins` is every accepted front door, primary first. */
export interface OwnerSettings { origin: string; origins: string[]; tokenHash: string; trustedProxies?: string[] }
function checkOrigin(origin: string): void {
  let url: URL;
  try { url = new URL(origin); } catch { throw new Error('Dashboard origin must be HTTPS (HTTP is allowed only on loopback).'); }
  if (url.origin !== origin || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) throw new Error('Dashboard origin must be HTTPS (HTTP is allowed only on loopback).');
}
export function ownerSettings(env: NodeJS.ProcessEnv = process.env): OwnerSettings | undefined {
  const primary = env.MAILROOM_DASHBOARD_ORIGIN; const tokenHash = env.MAILROOM_OWNER_TOKEN_HASH;
  const extra = (env.MAILROOM_DASHBOARD_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if (!primary && !extra.length && !tokenHash) return undefined;
  const origins = [...new Set([...(primary ? [primary] : []), ...extra])];
  if (!origins.length || !tokenHash || !/^[a-f0-9]{64}$/.test(tokenHash)) throw new Error('Dashboard needs an exact origin and SHA-256 owner credential hash.');
  if (origins.length > 8) throw new Error('Dashboard accepts at most 8 origins.');
  for (const origin of origins) checkOrigin(origin);
  const trustedProxies: string[] = [];
  for (const entry of (env.MAILROOM_DASHBOARD_TRUSTED_PROXIES ?? '').split(',')) {
    const address = entry.trim();
    if (!address) continue;
    const ip = canonicalIp(address);
    if (!ip) throw new Error('MAILROOM_DASHBOARD_TRUSTED_PROXIES must contain only IP addresses.');
    trustedProxies.push(ip);
  }
  return { origin: origins[0]!, origins, tokenHash, trustedProxies };
}
