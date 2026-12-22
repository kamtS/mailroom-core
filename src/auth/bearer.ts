import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ClientIdentity, Store } from '../store/store.js';
import type { Authenticator, AuthRequest, Principal } from './types.js';

const TOKEN_PATTERN = /^mr_([0-9a-f]{16})_[A-Za-z0-9_-]{43}$/;
/** Compared against when the client id is unknown, so that path costs the same. */
const DUMMY_HASH = Buffer.alloc(32);

function hashToken(token: string): Buffer {
  // 256 bits of entropy: a fast hash is sufficient, a password KDF would add nothing.
  return createHash('sha256').update(token).digest();
}

/** Creates a client and returns its token. The token exists only in this return value. */
export function createClient(store: Store, name: string, identity: ClientIdentity = {}): { id: string; token: string } {
  const id = randomBytes(8).toString('hex');
  const token = `mr_${id}_${randomBytes(32).toString('base64url')}`;
  store.insertClient(id, name, hashToken(token).toString('hex'), identity);
  return { id, token };
}

export class BearerAuthenticator implements Authenticator {
  constructor(private readonly store: Store) {}

  isConfigured(): boolean {
    return this.store.countActiveClients() > 0;
  }

  challenge(): string {
    return 'Bearer realm="mailroom"';
  }

  authenticate(request: AuthRequest): Principal | null {
    const match = /^Bearer\s+(\S+)$/i.exec(request.authorization ?? '');
    if (!match) return null;
    const token = match[1] as string;
    const id = TOKEN_PATTERN.exec(token)?.[1];
    // Revocation takes effect at once: the row is read on every request.
    const client = id ? this.store.getClientById(id) : null;
    const expected = client ? Buffer.from(client.tokenHash, 'hex') : DUMMY_HASH;
    const matches = timingSafeEqual(hashToken(token), expected);
    if (!client || !matches || client.revokedAt !== null) return null;
    this.store.touchClient(client.id);
    return { clientId: client.id, name: client.name };
  }
}
