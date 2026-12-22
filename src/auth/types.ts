/** Who is calling. Tool code sees only this, never how it was established. */
export interface Principal {
  clientId: string;
  name: string;
}

export interface AuthRequest {
  authorization: string | undefined;
}

/**
 * Seam for client authentication. Mailroom uses static bearer tokens. An OAuth
 * resource-server implementation (for claude.ai custom connectors) can replace
 * this without touching tool code: validate an access token here and extend
 * `challenge` with a resource_metadata URL.
 */
export interface Authenticator {
  authenticate(request: AuthRequest): Principal | null;
  /** False means nobody could ever authenticate, so the server must not start. */
  isConfigured(): boolean;
  /** Value of the WWW-Authenticate header on a 401. */
  challenge(): string;
}
