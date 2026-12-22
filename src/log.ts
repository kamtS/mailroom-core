/**
 * Structured logger. Only allow-listed scalar fields are written, so a stray
 * token, header or message body passed by mistake is dropped rather than logged.
 */
const ALLOWED_FIELDS = new Set([
  'method',
  'route',
  'status',
  'clientId',
  'mailboxId',
  'tool',
  'ms',
  'code',
  'port',
  'host',
  'attempt',
  'delayMs',
  'reason',
]);

type Level = 'info' | 'warn' | 'error';
export type LogFields = Record<string, unknown>;

function write(level: Level, event: string, fields: LogFields = {}): void {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = value;
    }
  }
  process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), level, event, ...safe })}\n`);
}

export const log = {
  info: (event: string, fields?: LogFields) => write('info', event, fields),
  warn: (event: string, fields?: LogFields) => write('warn', event, fields),
  error: (event: string, fields?: LogFields) => write('error', event, fields),
};
