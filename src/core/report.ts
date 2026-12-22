import type { SensitiveFilter } from './filter.js';
import { MAILBOX_MAX_PAGE_SIZE, ProviderError, RequestAborted, mapLimit, throwIfAborted, type MailProvider, type MessageMetadata } from './types.js';

export const REPORT_WINDOWS = { '7d': 7, '30d': 30, '90d': 90, '1y': 365, all: null } as const;
export type ReportWindow = keyof typeof REPORT_WINDOWS;

export interface ReportOptions {
  window: ReportWindow;
  sampleCap: number;
  /** Stops collecting after this long and reports a partial, flagged result. */
  timeBudgetMs?: number;
  concurrency?: number;
  topN?: number;
  now?: () => Date;
  signal?: AbortSignal;
}

export type SamplingReason = 'sample_cap' | 'time_budget' | 'rate_limited';

interface SenderAggregate {
  sender: string;
  count: number;
  unread: number;
}

interface ListAggregate extends SenderAggregate {
  listId?: string;
  lastSeen: Date;
}

export interface InboxReport {
  window: ReportWindow;
  sampling: {
    sampled: boolean;
    reason?: SamplingReason;
    examined: number;
    sampleCap: number;
    estimatedInWindow?: number;
    note: string;
  };
  mailboxTotals: { messages: number; threads?: number };
  window_totals: { examined: number; unread: number; unreadShare: number };
  categories: { category: string; count: number; unread: number }[];
  topSenders: { sender: string; count: number; unread: number; unreadShare: number }[];
  neverOpenedNewsletters: { sender: string; listId?: string; count: number; lastSeen: string; hasListUnsubscribe: true }[];
  /** Date only: an id or sender here would point at one specific message. */
  oldestUnread: { date: string; note: string } | null;
  labels: { name: string; system: boolean; total: number; unread: number }[];
  /** For the audit log. Client views must not include it. */
  withheldFromAggregates: number;
  note: string;
}

function address(from: string): string {
  const match = /<([^<>]+)>\s*$/.exec(from);
  return (match?.[1] ?? from).trim().toLowerCase();
}

const share = (part: number, whole: number): number => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 1000);

/**
 * Metadata-only inbox facts. Reads newest first, so a sampled report covers the
 * most recent messages in the window rather than a random subset, and says so.
 */
export async function buildInboxReport(provider: MailProvider, filter: SensitiveFilter, options: ReportOptions): Promise<InboxReport> {
  const now = options.now?.() ?? new Date();
  // Conservative on purpose: per-user provider quotas are easy to hit in parallel.
  const concurrency = options.concurrency ?? 5;
  const topN = options.topN ?? 25;
  const deadline = Date.now() + (options.timeBudgetMs ?? 50_000);
  const days = REPORT_WINDOWS[options.window];
  const after = days === null ? undefined : new Date(now.getTime() - days * 86_400_000);

  // The budget has to bind the reads in flight as well: one message in backoff can
  // otherwise hold a report past the budget, and past the client's timeout.
  const stopping = new AbortController();
  const budgetTimer = setTimeout(() => stopping.abort(), Math.max(0, deadline - Date.now()));
  budgetTimer.unref();
  const stop = options.signal ? AbortSignal.any([options.signal, stopping.signal]) : stopping.signal;

  // Not bound by the budget: a report without totals is not worth returning.
  const stats = await provider.getMailboxStats(options.signal);
  const senders = new Map<string, SenderAggregate>();
  const lists = new Map<string, ListAggregate>();
  const categories = new Map<string, { count: number; unread: number }>();
  let examined = 0;
  let unread = 0;
  let withheld = 0;
  let oldestUnread: MessageMetadata | null = null;
  let reason: SamplingReason | undefined;
  let estimatedInWindow: number | undefined;
  let cursor: string | undefined;

  const record = (meta: MessageMetadata): void => {
    examined += 1;
    if (meta.unread) unread += 1;
    const category = categories.get(meta.category ?? 'uncategorized') ?? { count: 0, unread: 0 };
    category.count += 1;
    if (meta.unread) category.unread += 1;
    categories.set(meta.category ?? 'uncategorized', category);
    if (filter.isSenderWithheld(meta.from)) {
      withheld += 1;
      return;
    }
    if (meta.unread && (!oldestUnread || meta.date < oldestUnread.date)) oldestUnread = meta;
    const sender = address(meta.from);
    const aggregate = senders.get(sender) ?? { sender, count: 0, unread: 0 };
    aggregate.count += 1;
    if (meta.unread) aggregate.unread += 1;
    senders.set(sender, aggregate);
    if (meta.hasListUnsubscribe) {
      const key = meta.listId ?? sender;
      const list = lists.get(key) ?? { sender, listId: meta.listId, count: 0, unread: 0, lastSeen: meta.date };
      list.count += 1;
      if (meta.unread) list.unread += 1;
      if (meta.date > list.lastSeen) list.lastSeen = meta.date;
      lists.set(key, list);
    }
  };

  /** Why collection may end early with what it has, or undefined to fail the report. */
  const stopReason = (err: unknown): SamplingReason | undefined => {
    if (err instanceof RequestAborted && !options.signal?.aborted) return 'time_budget';
    if (err instanceof ProviderError && err.code === 'rate_limited' && examined > 0) return 'rate_limited';
    return undefined;
  };

  collect: for (;;) {
    throwIfAborted(options.signal);
    if (Date.now() >= deadline) {
      reason = 'time_budget';
      break;
    }
    const pageSize = Math.min(MAILBOX_MAX_PAGE_SIZE, options.sampleCap - examined);
    let page;
    try {
      page = await provider.searchMessages({ text: [], after }, { pageSize, cursor, signal: stop });
    } catch (err) {
      reason = stopReason(err);
      if (!reason) throw err;
      break;
    }
    estimatedInWindow ??= page.estimatedTotal;
    for (let start = 0; start < page.refs.length; start += concurrency * 5) {
      throwIfAborted(options.signal);
      if (Date.now() >= deadline) {
        reason = 'time_budget';
        break collect;
      }
      const batch = page.refs.slice(start, start + concurrency * 5);
      try {
        // Recorded as each read lands, so a batch cut short keeps what it got.
        await mapLimit(batch, concurrency, async (ref) => {
          const meta = await provider.getMessageMetadata(ref.id, stop);
          if (meta) record(meta);
        });
      } catch (err) {
        reason = stopReason(err);
        if (!reason) throw err;
        stopping.abort();
        break collect;
      }
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
    if (examined >= options.sampleCap) {
      reason = 'sample_cap';
      break;
    }
  }

  clearTimeout(budgetTimer);

  const sampled = reason !== undefined;
  const senderList = [...senders.values()].sort((a, b) => b.count - a.count || a.sender.localeCompare(b.sender));
  const oldest = oldestUnread as MessageMetadata | null;
  return {
    window: options.window,
    sampling: {
      sampled,
      reason,
      examined,
      sampleCap: options.sampleCap,
      estimatedInWindow,
      note: sampled
        ? `SAMPLED: only the ${examined} most recent messages in the window were examined (stopped by ${reason}). Counts below describe that sample, not the whole mailbox; older mail is not represented.`
        : 'Complete: every message in the window was examined.',
    },
    mailboxTotals: { messages: stats.totalMessages, threads: stats.totalThreads },
    window_totals: { examined, unread, unreadShare: share(unread, examined) },
    categories: [...categories].map(([category, value]) => ({ category, ...value })).sort((a, b) => b.count - a.count),
    topSenders: senderList.slice(0, topN).map((item) => ({ ...item, unreadShare: share(item.unread, item.count) })),
    neverOpenedNewsletters: [...lists.values()]
      .filter((list) => list.unread === list.count)
      .sort((a, b) => b.count - a.count)
      .slice(0, topN)
      .map((list) => ({ sender: list.sender, listId: list.listId, count: list.count, lastSeen: list.lastSeen.toISOString(), hasListUnsubscribe: true as const })),
    oldestUnread: oldest && {
      date: oldest.date.toISOString(),
      note: sampled ? 'Oldest unread within the sample; older unread mail may exist.' : 'Oldest unread in the window.',
    },
    labels: stats.labels,
    withheldFromAggregates: withheld,
    note: 'Facts and candidates only. Nothing was changed. Any cleanup must be done by the owner.',
  };
}
