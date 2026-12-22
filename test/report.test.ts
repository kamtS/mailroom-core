import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_FILTER_CONFIG, SensitiveFilter } from '../src/core/filter.js';
import { buildInboxReport } from '../src/core/report.js';
import { ProviderError, RequestAborted, type MailProvider } from '../src/core/types.js';
import { GmailClient, RefreshingTokenSource } from '../src/providers/gmail/client.js';
import { GmailProvider } from '../src/providers/gmail/provider.js';
import { FakeGmail, type FakeMessage } from './helpers/fake-gmail.js';

const DAY = 86_400_000;
const now = new Date('2026-10-31T00:00:00Z');
const filter = new SensitiveFilter(DEFAULT_FILTER_CONFIG);
let gmail: FakeGmail;
let provider: GmailProvider;

beforeEach(async () => {
  gmail = new FakeGmail();
  await gmail.start();
  const tokens = new RefreshingTokenSource({ tokenUrl: gmail.endpoints.tokenUrl, client: { clientId: 'c', clientSecret: 's' }, getRefreshToken: () => 'r', onRotated: () => undefined });
  provider = new GmailProvider(new GmailClient({ baseUrl: gmail.endpoints.apiBaseUrl, tokens, sleep: async () => undefined }));
});

afterEach(async () => {
  await gmail.stop();
});

function message(index: number, over: Partial<FakeMessage> = {}): FakeMessage {
  return { id: `m${index}`, date: now.getTime() - index * 3_600_000, labels: ['INBOX'], from: 'Person <person@example.com>', text: 'BODY-MUST-NOT-BE-READ', ...over };
}

const run = (sampleCap = 1000, window: '7d' | '30d' | 'all' = 'all') => buildInboxReport(provider, filter, { window, sampleCap, now: () => now });

describe('inbox report', () => {
  it('uses metadata only, never full bodies', async () => {
    gmail.state.messages = [message(1)];
    const report = await run();
    const fetched = gmail.state.requests.filter((r) => /^messages\/./.test(r.path));
    expect(fetched.length).toBeGreaterThan(0);
    expect(fetched.every((r) => r.format === 'metadata')).toBe(true);
    expect(JSON.stringify(report)).not.toContain('BODY-MUST-NOT-BE-READ');
  });

  it('computes totals, unread, categories, senders, newsletters, oldest unread and labels', async () => {
    gmail.state.messages = [
      message(1, { from: 'Big <big@news.example>', labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], headers: { 'List-Unsubscribe': '<https://u.example/secret-token>', 'List-Id': '<weekly.news.example>' } }),
      message(2, { from: 'Big <big@news.example>', labels: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'], headers: { 'List-Unsubscribe': '<https://u.example/secret-token>', 'List-Id': '<weekly.news.example>' } }),
      message(3, { from: 'Read <read@news.example>', labels: ['INBOX', 'CATEGORY_UPDATES'], headers: { 'List-Unsubscribe': '<https://u.example/x>' } }),
      message(4, { from: 'Friend <friend@example.com>', labels: ['INBOX', 'UNREAD', 'CATEGORY_PERSONAL'] }),
    ];
    const report = await run();
    expect(report.sampling.sampled).toBe(false);
    expect(report.window_totals).toEqual({ examined: 4, unread: 3, unreadShare: 0.75 });
    expect(report.categories).toContainEqual({ category: 'promotions', count: 2, unread: 2 });
    expect(report.topSenders[0]).toEqual({ sender: 'big@news.example', count: 2, unread: 2, unreadShare: 1 });
    expect(report.neverOpenedNewsletters).toHaveLength(1);
    expect(report.neverOpenedNewsletters[0]).toMatchObject({ sender: 'big@news.example', listId: '<weekly.news.example>', count: 2 });
    expect(report.oldestUnread).toEqual({ date: expect.any(String), note: expect.any(String) });
    expect(report.mailboxTotals.messages).toBe(12345);
    expect(report.labels.map((label) => label.name)).toContain('Receipts');
    expect(JSON.stringify(report)).not.toContain('secret-token');
  });

  it('flags results as sampled when the cap is hit and stops reading', async () => {
    gmail.state.messages = Array.from({ length: 1200 }, (_, i) => message(i));
    const report = await run(700);
    expect(report.sampling).toMatchObject({ sampled: true, reason: 'sample_cap', examined: 700, estimatedInWindow: 1200 });
    expect(report.sampling.note).toMatch(/SAMPLED/);
    expect(report.oldestUnread).toBeNull();
    expect(gmail.state.requests.filter((r) => /^messages\/./.test(r.path))).toHaveLength(700);
  });

  it('does not flag sampling when a mailbox fits the cap exactly', async () => {
    gmail.state.messages = Array.from({ length: 10 }, (_, i) => message(i));
    expect((await run(10)).sampling).toMatchObject({ sampled: false, examined: 10 });
  });

  it('paginates past one provider page', async () => {
    gmail.state.messages = Array.from({ length: 620 }, (_, i) => message(i));
    expect((await run(5000)).sampling).toMatchObject({ sampled: false, examined: 620 });
  });

  it('respects the window', async () => {
    gmail.state.messages = [message(1), { ...message(2), date: now.getTime() - 20 * DAY }];
    expect((await run(1000, '7d')).window_totals.examined).toBe(1);
  });

  it('survives rate limiting mid-report', async () => {
    gmail.state.messages = Array.from({ length: 30 }, (_, i) => message(i));
    gmail.state.failures.push({ status: 429 }, { status: 403, body: { error: { errors: [{ reason: 'rateLimitExceeded' }] } } });
    expect((await run()).window_totals.examined).toBe(30);
  });

  it('keeps sensitive senders out of named aggregates', async () => {
    gmail.state.messages = [
      message(1, { from: 'Bank <alerts@commbank.com.au>', labels: ['INBOX', 'UNREAD'] }),
      message(2, { from: 'Friend <friend@example.com>' }),
    ];
    const report = await run();
    expect(report.withheldFromAggregates).toBe(1);
    expect(report.window_totals.examined).toBe(2);
    expect(JSON.stringify(report)).not.toContain('commbank');
  });

  it('handles an empty mailbox', async () => {
    const report = await run();
    expect(report.window_totals.unreadShare).toBe(0);
    expect(report.oldestUnread).toBeNull();
  });
});

describe('partial reports', () => {
  it('flags a report cut short by the time budget', async () => {
    gmail.state.messages = [message(1), message(2)];
    const report = await buildInboxReport(provider, filter, { window: 'all', sampleCap: 100, timeBudgetMs: 0, now: () => now });
    expect(report.sampling).toMatchObject({ sampled: true, reason: 'time_budget' });
  });

  it('returns what it has, flagged, if rate limits outlast the retries', async () => {
    let calls = 0;
    const stub = {
      getMailboxStats: async () => ({ totalMessages: 100, totalThreads: 100, labels: [] }),
      searchMessages: async () => ({ refs: Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, threadId: `m${i}` })), estimatedTotal: 100 }),
      getMessageMetadata: async (id: string) => {
        if (++calls > 25) throw new ProviderError('rate_limited', 'slow down', 429);
        return { id, date: now, from: 'a@example.com', hasListUnsubscribe: false, unread: false };
      },
    } as unknown as MailProvider;
    const report = await buildInboxReport(stub, filter, { window: 'all', sampleCap: 100, now: () => now });
    expect(report.sampling).toMatchObject({ sampled: true, reason: 'rate_limited', examined: 25 });
  });

  describe('with a read stuck in backoff', () => {
    /** The first 25 reads land; the rest hang until told to stop, as a backoff would. */
    const stuck = (): MailProvider => {
      let calls = 0;
      return {
        getMailboxStats: async () => ({ totalMessages: 100, totalThreads: 100, labels: [] }),
        searchMessages: async () => ({ refs: Array.from({ length: 100 }, (_, i) => ({ id: `m${i}`, threadId: `m${i}` })) }),
        getMessageMetadata: (id: string, signal: AbortSignal) =>
          ++calls <= 25
            ? Promise.resolve({ id, date: now, from: 'a@example.com', hasListUnsubscribe: false, unread: false })
            : new Promise((_, reject) => signal.addEventListener('abort', () => reject(new RequestAborted('stopped')))),
      } as unknown as MailProvider;
    };

    it('still returns at the time budget, with what it read', async () => {
      const report = await buildInboxReport(stuck(), filter, { window: 'all', sampleCap: 100, timeBudgetMs: 50, now: () => now });
      expect(report.sampling).toMatchObject({ sampled: true, reason: 'time_budget', examined: 25 });
    });

    it('fails rather than reporting when the client cancels', async () => {
      const cancelled = new AbortController();
      const report = buildInboxReport(stuck(), filter, { window: 'all', sampleCap: 100, signal: cancelled.signal, now: () => now });
      setTimeout(() => cancelled.abort(), 20);
      await expect(report).rejects.toBeInstanceOf(RequestAborted);
    });
  });

  it('fails outright if rate limited before reading anything', async () => {
    const stub = {
      getMailboxStats: async () => ({ totalMessages: 0, totalThreads: 0, labels: [] }),
      searchMessages: async () => {
        throw new ProviderError('rate_limited', 'slow down', 429);
      },
    } as unknown as MailProvider;
    await expect(buildInboxReport(stub, filter, { window: 'all', sampleCap: 10 })).rejects.toMatchObject({ code: 'rate_limited' });
  });
});
