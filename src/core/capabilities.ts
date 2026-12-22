/**
 * The independent capability vocabulary. Availability, explicit grants and
 * actual provider consent are separate gates; no capability implies another.
 */
export const CAPABILITIES = ['read', 'chat_read', 'calendar_read', 'organize', 'draft', 'send'] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** Capabilities that can actually be granted in this version. */
export const GRANTABLE_CAPABILITIES: readonly Capability[] = CAPABILITIES;

export function isCapability(value: string): value is Capability {
  return (CAPABILITIES as readonly string[]).includes(value);
}

export class CapabilityError extends Error {
  override name = 'CapabilityError';
}

export function assertGrantable(value: string): asserts value is Capability {
  if (!isCapability(value)) {
    throw new CapabilityError(`Unknown capability "${value}". Known capabilities: ${CAPABILITIES.join(', ')}.`);
  }
}
