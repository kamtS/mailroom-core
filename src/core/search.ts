import { createHash } from 'node:crypto';
import type { SensitiveFilter } from './filter.js';
import { QueryError } from './query.js';
import { ProviderError, mapLimit, throwIfAborted, yieldToEventLoop, type MailMessage, type MailProvider, type MailQuery } from './types.js';

/** Fixed so a stored offset still lands on the same message when the client changes `limit`. */
const PROVIDER_PAGE_SIZE = 50;
const FETCH_CONCURRENCY = 6;
/**
 * A short or empty page next to a cursor would reveal withheld mail, so scanning
 * continues past it. Bounded so one search cannot walk a whole mailbox.
 */
const MAX_SCAN_ROUNDS = 4;
/** Later rounds look further ahead, so a small `limit` still gets past a run of withheld mail. */
const LOOK_AHEAD = PROVIDER_PAGE_SIZE;

export interface SearchTarget {
  mailboxId: string;
  provider: MailProvider;
  filter: SensitiveFilter;
}

/** Where to resume in one mailbox: provider page plus offset, or done. */
interface Position {
  c?: string;
  s: number;
  d?: boolean;
}

interface Candidate {
  message: MailMessage;
  withheld: boolean;
  position: Position;
}

interface MailboxScan {
  target: SearchTarget;
  candidates: Candidate[];
  index: number;
  after: Position;
}

export interface SearchHit {
  mailboxId: string;
  message: MailMessage;
}

/** Per-mailbox tallies are for the audit log. Clients only ever see hits and errors. */
interface MailboxTally {
  mailboxId: string;
  returnedIds: string[];
  withheld: number;
  error?: string;
}

export interface SearchOutcome {
  hits: SearchHit[];
  nextCursor?: string;
  perMailbox: MailboxTally[];
}

function fingerprint(rawQuery: string): string {
  return createHash('sha256').update(rawQuery).digest('base64url').slice(0, 16);
}

function encodeCursor(rawQuery: string, positions: Record<string, Position>): string {
  return Buffer.from(JSON.stringify({ q: fingerprint(rawQuery), m: positions })).toString('base64url');
}

function decodeCursor(cursor: string, rawQuery: string): Record<string, Position> {
  let decoded: { q?: string; m?: Record<string, Position> } | null;
  try {
    decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as typeof decoded;
  } catch {
    throw new QueryError('Invalid cursor.');
  }
  if (typeof decoded !== 'object' || decoded === null) throw new QueryError('Invalid cursor.');
  if (decoded.q !== fingerprint(rawQuery) || typeof decoded.m !== 'object' || decoded.m === null) {
    throw new QueryError('Cursor does not match this query.');
  }
  for (const position of Object.values(decoded.m)) {
    const valid = Number.isInteger(position?.s) && position.s >= 0 && (position.c === undefined || typeof position.c === 'string');
    if (!valid) throw new QueryError('Invalid cursor.');
  }
  return decoded.m;
}

async function scanMailbox(target: SearchTarget, query: MailQuery, start: Position, limit: number): Promise<MailboxScan> {
  const scan: MailboxScan = { target, candidates: [], index: 0, after: { s: 0, d: true } };
  let cursor = start.c;
  let skip = start.s;
  let wanted = limit;
  for (;;) {
    const page = await target.provider.searchMessages(query, { pageSize: PROVIDER_PAGE_SIZE, cursor });
    const remaining = page.refs.slice(skip);
    const take = remaining.slice(0, wanted);
    const messages = await mapLimit(take, FETCH_CONCURRENCY, (ref) => target.provider.getMessage(ref.id));
    for (const [offset, message] of messages.entries()) {
      if (!message) continue;
      scan.candidates.push({ message, withheld: target.filter.isWithheld(message), position: { c: cursor, s: skip + offset } });
      await yieldToEventLoop();
    }
    wanted -= take.length;
    if (take.length < remaining.length) {
      scan.after = { c: cursor, s: skip + take.length };
      return scan;
    }
    if (!page.nextCursor) return scan;
    cursor = page.nextCursor;
    skip = 0;
    if (wanted === 0) {
      scan.after = { c: cursor, s: 0 };
      return scan;
    }
  }
}

/**
 * K-way merge by date across mailboxes. Withheld messages are consumed but never
 * returned. A merge stops as soon as a mailbox with more mail has no fetched
 * candidate left, because its next message might be newer.
 */
function merge(scans: MailboxScan[], wanted: number, tallies: Map<string, MailboxTally>): SearchHit[] {
  const hits: SearchHit[] = [];
  while (hits.length < wanted) {
    if (scans.some((scan) => scan.index >= scan.candidates.length && !scan.after.d)) break;
    let best: MailboxScan | undefined;
    for (const scan of scans) {
      const head = scan.candidates[scan.index];
      if (!head) continue;
      const current = best?.candidates[best.index];
      if (!current || head.message.date > current.message.date) best = scan;
    }
    if (!best) break;
    const head = best.candidates[best.index++] as Candidate;
    const tally = tallies.get(best.target.mailboxId) as MailboxTally;
    if (head.withheld) {
      tally.withheld += 1;
    } else {
      tally.returnedIds.push(head.message.id);
      hits.push({ mailboxId: best.target.mailboxId, message: head.message });
    }
  }
  return hits;
}

export async function searchMailboxes(input: {
  targets: SearchTarget[];
  query: MailQuery;
  rawQuery: string;
  limit: number;
  cursor?: string;
  signal?: AbortSignal;
}): Promise<SearchOutcome> {
  const { targets, query, rawQuery, limit, signal } = input;
  const startPositions = input.cursor ? decodeCursor(input.cursor, rawQuery) : null;

  const positions: Record<string, Position> = {};
  const tallies = new Map<string, MailboxTally>();
  const included: SearchTarget[] = [];
  for (const target of targets) {
    const position = startPositions ? startPositions[target.mailboxId] : { s: 0 };
    // Absent from a cursor means the mailbox was granted mid-pagination: leave it out.
    if (!position) continue;
    positions[target.mailboxId] = position;
    tallies.set(target.mailboxId, { mailboxId: target.mailboxId, returnedIds: [], withheld: 0 });
    included.push(target);
  }

  const hits: SearchHit[] = [];
  for (let round = 0; round < MAX_SCAN_ROUNDS && hits.length < limit; round++) {
    throwIfAborted(signal);
    const active = included.filter((target) => !positions[target.mailboxId]?.d && !tallies.get(target.mailboxId)?.error);
    if (active.length === 0) break;
    const wanted = limit - hits.length;
    const settled = await Promise.allSettled(
      active.map((target) => scanMailbox(target, query, positions[target.mailboxId] as Position, round === 0 ? wanted : Math.max(wanted, LOOK_AHEAD))),
    );
    const scans: MailboxScan[] = [];
    settled.forEach((result, index) => {
      const target = active[index] as SearchTarget;
      if (result.status === 'fulfilled') scans.push(result.value);
      // The client's own bad input, not a mailbox failure.
      else if (result.reason instanceof QueryError) throw result.reason;
      else (tallies.get(target.mailboxId) as MailboxTally).error = result.reason instanceof ProviderError ? result.reason.code : 'internal_error';
    });
    hits.push(...merge(scans, wanted, tallies));
    for (const scan of scans) positions[scan.target.mailboxId] = scan.candidates[scan.index]?.position ?? scan.after;
  }

  const more = Object.values(positions).some((position) => !position.d);
  return { hits, perMailbox: [...tallies.values()], nextCursor: more ? encodeCursor(rawQuery, positions) : undefined };
}
