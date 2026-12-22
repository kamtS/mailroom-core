import { describe, expect, it } from 'vitest';
import { canonicalIp, clientIp } from '../src/http/client-ip.js';

describe('client IP', () => {
  const trusted = new Set([canonicalIp('192.0.2.1')!]);

  it('accepts a single IP from an explicitly trusted peer', () => {
    expect(clientIp('::ffff:192.0.2.1', ' 2001:0DB8:0:0:0:0:0:1 ', trusted)).toBe('2001:db8::1');
  });

  it('uses the socket IP for direct requests and requires a known peer for forwarding', () => {
    expect(clientIp('192.0.2.2', '2001:db8::1', trusted)).toBe(canonicalIp('192.0.2.2'));
    expect(clientIp('192.0.2.1', '2001:db8::1', new Set())).toBe(canonicalIp('192.0.2.1'));
    expect(clientIp(undefined, '2001:db8::1', trusted)).toBeUndefined();
  });

  it.each([undefined, 'not an IP', '192.0.2.3:443', 'fe80::1%en0', '192.0.2.3, 192.0.2.4', ['192.0.2.3', '192.0.2.4']].map(value => [value]))(
    'uses the socket IP for an invalid or ambiguous forwarded address (%j)',
    forwarded => expect(clientIp('192.0.2.1', forwarded, trusted)).toBe(canonicalIp('192.0.2.1')),
  );
});
