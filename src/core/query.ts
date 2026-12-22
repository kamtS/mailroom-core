import type { MailQuery } from './types.js';

export class QueryError extends Error {
  override name = 'QueryError';
}

const TOKEN = /(\w+):"([^"]*)"|(\w+):(\S+)|"([^"]*)"|(\S+)/g;

function parseDate(value: string, field: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  // The round trip catches dates that roll over, such as 2026-02-31.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new QueryError(`${field}: expects a date as YYYY-MM-DD.`);
  }
  return date;
}

/**
 * Parses the neutral query language into a MailQuery. Providers render it into
 * their own syntax, so client text can never reach a provider query verbatim.
 * Supported: free text, "phrases", from: to: subject: label: after: before:
 * is:unread is:read has:attachment. Unknown operators are treated as text.
 */
export function parseQuery(input: string): MailQuery {
  const query: MailQuery = { text: [] };
  for (const match of input.matchAll(TOKEN)) {
    const operator = (match[1] ?? match[3])?.toLowerCase();
    const value = match[2] ?? match[4];
    if (operator === undefined || value === undefined) {
      const text = match[5] ?? match[6];
      if (text) query.text.push(text);
      continue;
    }
    switch (operator) {
      case 'from':
        query.from = value;
        break;
      case 'to':
        query.to = value;
        break;
      case 'subject':
        query.subject = value;
        break;
      case 'label':
        query.label = value;
        break;
      case 'after':
        query.after = parseDate(value, 'after');
        break;
      case 'before':
        query.before = parseDate(value, 'before');
        break;
      case 'is':
        if (value === 'unread') query.unread = true;
        else if (value === 'read') query.unread = false;
        else query.text.push(`is:${value}`);
        break;
      case 'has':
        if (value === 'attachment') query.hasAttachment = true;
        else query.text.push(`has:${value}`);
        break;
      default:
        query.text.push(`${operator}:${value}`);
    }
  }
  return query;
}
