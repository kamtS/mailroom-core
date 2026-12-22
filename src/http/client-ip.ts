import { isIP } from 'node:net';

export function canonicalIp(address: string | undefined): string | undefined {
  if (!address || address.includes('%')) return undefined;
  const family = isIP(address);
  if (family === 0) return undefined;
  // Give IPv4 and IPv4-mapped IPv6 the same key.
  const ipv6 = family === 4 ? `::ffff:${address}` : address;
  return new URL(`http://[${ipv6}]`).hostname.slice(1, -1);
}

/** The trusted proxy supplies a single verified address, replacing incoming values. */
export function clientIp(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trustedProxies: ReadonlySet<string>,
): string | undefined {
  const peer = canonicalIp(remoteAddress);
  if (!peer || !trustedProxies.has(peer) || typeof forwardedFor !== 'string') return peer;
  return canonicalIp(forwardedFor.trim()) ?? peer;
}
