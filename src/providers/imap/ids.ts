/**
 * Stable, URL-safe message and attachment identifiers for IMAP.
 * Every id matches `^[\w-]+$` and fits within the 256-character tool schema limit.
 */

export const MAX_IMAP_ID_LEN = 256;

export interface DecodedImapMessageId {
  folder: string;
  uidValidity: bigint;
  uid: number;
}

const MESSAGE_ID_RE = /^im1_([0-9]{1,20})_([1-9][0-9]{0,11})_([A-Za-z0-9_-]{1,210})$/;
const ATTACHMENT_ID_RE = /^p_([1-9][0-9]{0,4}(?:_[1-9][0-9]{0,4}){0,15})$/;

function hasControl(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function encodeImapMessageId(folder: string, uidValidity: bigint | number, uid: number): string | null {
  if (!folder || hasControl(folder)) return null;
  if (!Number.isInteger(uid) || uid <= 0 || uid > 0xffffffff) return null;
  const validity = typeof uidValidity === 'bigint' ? uidValidity : BigInt(uidValidity);
  if (validity < 0n) return null;
  const encodedFolder = Buffer.from(folder, 'utf8').toString('base64url');
  const id = `im1_${validity.toString()}_${uid}_${encodedFolder}`;
  return id.length <= MAX_IMAP_ID_LEN ? id : null;
}

export function decodeImapMessageId(id: string): DecodedImapMessageId | null {
  if (id.length > MAX_IMAP_ID_LEN) return null;
  const match = MESSAGE_ID_RE.exec(id);
  if (!match) return null;
  const uidValidity = BigInt(match[1]!);
  const uid = Number(match[2]!);
  if (!Number.isInteger(uid) || uid <= 0 || uid > 0xffffffff) return null;
  const encodedFolder = match[3]!;
  const folder = Buffer.from(encodedFolder, 'base64url').toString('utf8');
  // Require canonical base64url encoding so two ids cannot alias the same message.
  if (!folder || hasControl(folder) || Buffer.from(folder, 'utf8').toString('base64url') !== encodedFolder) {
    return null;
  }
  return { folder, uidValidity, uid };
}

export function encodeImapAttachmentId(part: string): string | null {
  if (!/^[1-9][0-9]{0,4}(?:\.[1-9][0-9]{0,4}){0,15}$/.test(part)) return null;
  const id = `p_${part.replace(/\./g, '_')}`;
  return id.length <= MAX_IMAP_ID_LEN ? id : null;
}

export function decodeImapAttachmentId(id: string): string | null {
  if (id.length > MAX_IMAP_ID_LEN) return null;
  const match = ATTACHMENT_ID_RE.exec(id);
  if (!match) return null;
  return match[1]!.replace(/_/g, '.');
}
