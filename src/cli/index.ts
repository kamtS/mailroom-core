#!/usr/bin/env node
import { CAPABILITIES, assertGrantable, type Capability } from '../core/capabilities.js';
import { availableCapabilitiesForMailbox } from '../providers/registry.js';
import { newOwnerCredential, ownerSettings } from '../dashboard/owner.js';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createClient } from '../auth/bearer.js';
import { ConfigError, DEFAULT_OAUTH_CLIENT, MICROSOFT_OAUTH_CLIENT, loadOAuthClients, type OAuthProvider, loadServerConfig, resolvePaths } from '../config.js';
import { DEFAULT_RULES, RULE_CATEGORIES, RULE_FIELDS, validateRule, type FilterRule, type RuleCategory, type RuleField } from '../core/filter.js';
import { parseEncryptionKey } from '../crypto.js';
import { startServer } from '../http/start.js';
import { connectorFor } from '../providers/connectors.js';
import { loopbackFlow, manualFlow } from '../providers/oauth.js';
import { Store, type MailboxRecord } from '../store/store.js';
import { registerImapMailbox, registerMailbox } from './register-mailbox.js';

const USAGE = `mailroom: capability-gated MCP gateway for mailboxes

  mailroom init
  mailroom serve
  mailroom owner-key <private-file>
  mailroom mailbox add [--oauth-client <name>] [--login-hint <address>] [--headless]
  mailroom mailbox add --provider outlook [--oauth-client <name>] [--login-hint <address>] [--headless]  (experimental)
  mailroom mailbox add --provider imap --host <host> [--port <port>] [--starttls] --username <user> [--address <email>]
  mailroom mailbox upgrade <mailbox> --capabilities read,chat_read,calendar_read,draft,organize,send [--headless]
  mailroom mailbox capabilities <mailbox> read,chat_read,calendar_read,draft,organize,send
  mailroom mailbox list
  mailroom mailbox remove <mailbox>
  mailroom client add <name>
  mailroom client list
  mailroom client revoke <client>
  mailroom grant add <client> <mailbox> [--capability read|chat_read|calendar_read|draft|organize|send]
  mailroom grant remove <client> <mailbox> --all
  mailroom grant list
  mailroom grant remove <client> <mailbox> [--capability read|chat_read|calendar_read|draft|organize|send]
  mailroom audit tail [-n <count>] [--follow]
  mailroom rules list [<mailbox>]
  mailroom rules filter <mailbox> on|off
  mailroom rules disable <mailbox> <rule-id>
  mailroom rules enable <mailbox> <rule-id>
  mailroom rules add <mailbox> --id <id> --field <field> --pattern <regex> [--category <category>] [--description <text>]
  mailroom rules remove <mailbox> <rule-id>
  mailroom rules allow-sender <mailbox> <address|@domain>
  mailroom rules unallow-sender <mailbox> <address|@domain>
  mailroom rules report <mailbox> top-senders on|off
  mailroom rules report <mailbox> labels all|system

Environment: MAILROOM_ENCRYPTION_KEY (required), MAILROOM_HOME, GOOGLE_CLIENT_ID,
GOOGLE_CLIENT_SECRET, MICROSOFT_CLIENT_ID, MICROSOFT_TENANT_ID, MAILROOM_HOST,
MAILROOM_PORT, MAILROOM_ALLOWED_HOSTS, MAILROOM_OWNER_TOKEN_HASH,
MAILROOM_DASHBOARD_ORIGIN.
`;

/** `--provider` spellings for OAuth mailboxes. Graph is how Mailroom reaches Outlook. */
const OAUTH_PROVIDER_NAMES: Record<string, OAuthProvider | undefined> = { gmail: 'gmail', outlook: 'microsoft', graph: 'microsoft', microsoft: 'microsoft' };

const paths = resolvePaths();

function openStore(): Store {
  if (!existsSync(paths.db)) throw new ConfigError('No database found. Run: mailroom init');
  return new Store(paths.db);
}

function requireKey(store: Store): Buffer {
  const key = parseEncryptionKey(process.env.MAILROOM_ENCRYPTION_KEY);
  store.verifyKey(key);
  return key;
}

function findMailbox(store: Store, value: string | undefined): MailboxRecord {
  const mailbox = value ? store.getMailbox(value) : null;
  if (!mailbox) throw new ConfigError('Mailbox not found. See: mailroom mailbox list');
  return mailbox;
}

function findClient(store: Store, value: string | undefined) {
  const client = value ? store.getClient(value) : null;
  if (!client) throw new ConfigError('Client not found. See: mailroom client list');
  return client;
}

function table(rows: Record<string, unknown>[]): void {
  if (rows.length === 0) console.log('(none)');
  else for (const row of rows) console.log(Object.values(row).map((value) => String(value ?? '-')).join('\t'));
}

function init(): void {
  const key = parseEncryptionKey(process.env.MAILROOM_ENCRYPTION_KEY);
  const store = new Store(paths.db);
  chmodSync(paths.home, 0o700);
  if (store.isInitialised()) {
    store.verifyKey(key);
    console.log(`Already initialised: ${paths.home}`);
  } else {
    store.initialiseKey(key);
    console.log(`Initialised ${paths.db}`);
  }
  store.close();
  if (!existsSync(paths.config)) {
    writeFileSync(paths.config, `${JSON.stringify({ oauthClients: {} }, null, 2)}\n`, { mode: 0o600 });
    console.log(`Created ${paths.config} (add OAuth clients here, or use GOOGLE_CLIENT_ID/SECRET or MICROSOFT_CLIENT_ID).`);
  }
  console.log('Next: connect a mailbox (mailroom mailbox add --provider imap ...), then client add, then grant add.');
}

/** One line from stdin, so this also works when piped or through `docker exec -i`. */
async function readLine(): Promise<string> {
  const lines = createInterface({ input: process.stdin });
  const closed = once(lines, 'close').then(() => {
    throw new Error('No input received.');
  });
  try {
    const [line] = (await Promise.race([once(lines, 'line'), closed])) as [string];
    return line;
  } finally {
    lines.close();
    closed.catch(() => undefined);
  }
}

async function mailbox(sub: string | undefined, args: string[]): Promise<void> {
  const store = openStore();
  try {
    if (sub === 'add' || sub === 'upgrade') {
      const target = sub === 'upgrade' ? findMailbox(store, args.shift()) : undefined;
      if (target && target.provider !== 'gmail') {
        throw new ConfigError(`${target.provider === 'microsoft' ? 'Outlook' : target.provider.toUpperCase()} mailboxes are read-only in this version and cannot be upgraded.`);
      }
      const { values } = parseArgs({
        args,
        options: {
          provider: { type: 'string' },
          host: { type: 'string' },
          port: { type: 'string' },
          starttls: { type: 'boolean', default: false },
          username: { type: 'string' },
          address: { type: 'string' },
          capabilities: { type: 'string' },
          'oauth-client': { type: 'string' },
          'login-hint': { type: 'string' },
          headless: { type: 'boolean', default: false },
        },
      });
      if (sub === 'add' && values.provider === 'imap') {
        if (values.capabilities && values.capabilities !== 'read') {
          throw new ConfigError('IMAP mailboxes are read-only in this version.');
        }
        if (!values.host || !values.username) {
          throw new ConfigError('Usage: mailroom mailbox add --provider imap --host <host> [--port <port>] [--starttls] --username <user> [--address <email>]');
        }
        const port = values.port === undefined ? undefined : Number(values.port);
        if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
          throw new ConfigError('IMAP port must be an integer between 1 and 65535.');
        }
        const key = requireKey(store);
        console.log('Enter the IMAP app password (prefer an IMAP-only app password with SMTP disabled) and press Enter:');
        const password = (await readLine()).trim();
        const record = await registerImapMailbox(store, key, {
          host: values.host,
          port,
          secure: !values.starttls,
          username: values.username,
          password,
          address: values.address,
        });
        console.log(`${target ? 'Upgraded' : 'Added'} ${record.address} as ${record.id} (provider: imap, read-only).`);
        return;
      }
      // Absent: the provider follows the chosen OAuth client.
      const provider = sub === 'upgrade' ? 'gmail' : values.provider === undefined || !Object.hasOwn(OAUTH_PROVIDER_NAMES, values.provider) ? undefined : OAUTH_PROVIDER_NAMES[values.provider];
      if (values.provider !== undefined && !provider) {
        throw new ConfigError(`Unsupported provider "${values.provider}". Use gmail, outlook (graph) or imap.`);
      }
      const capabilities = (values.capabilities?.split(',') ?? ['read']) as Capability[];
      for (const capability of capabilities) assertGrantable(capability);
      if (!capabilities.length || new Set(capabilities).size !== capabilities.length || (!target && capabilities.some(c => c !== 'read'))) throw new ConfigError('Use mailbox upgrade <inbox> --capabilities read,chat_read,calendar_read,draft,organize,send for explicit per-inbox re-consent.');
      const key = requireKey(store);
      const clientName = values['oauth-client'] ?? target?.oauthClient ?? (provider === 'microsoft' ? MICROSOFT_OAUTH_CLIENT : DEFAULT_OAUTH_CLIENT);
      const client = loadOAuthClients(paths)[clientName];
      if (!client) throw new ConfigError(`OAuth client "${clientName}" is not configured. Set GOOGLE_CLIENT_ID/SECRET, MICROSOFT_CLIENT_ID (client "microsoft") or add it to ${paths.config}.`);
      const connector = connectorFor(client);
      if (provider && connector.provider !== provider) throw new ConfigError(`OAuth client "${clientName}" is a ${connector.label} client. Pass --provider ${connector.provider === 'microsoft' ? 'outlook' : 'gmail'} or choose another --oauth-client.`);
      const profile = connector.profile(target?.address ?? values['login-hint'], capabilities);
      const result = values.headless
        ? await manualFlow(profile, {
            onAuthUrl: (url) =>
              console.log(
                `Open this URL in a browser on any machine and approve the explicitly selected provider capabilities:\n\n${url}\n\n` +
                  'Afterwards the browser fails to load a local page. That is expected.\n' +
                  'Copy the whole URL from the address bar, paste it here and press Enter:',
              ),
            readInput: readLine,
          })
        : await loopbackFlow(profile, {
            onAuthUrl: (url) => console.log(`Open this URL in a browser on this machine and approve the explicitly selected provider capabilities:\n\n${url}\n\nWaiting... (on a remote server, use --headless)`),
          });
      const record = await registerMailbox(store, key, clientName, connector, result, target ? { mailboxId: target.id, capabilities } : undefined);
      console.log(`${target ? 'Upgraded' : 'Added'} ${record.address} as ${record.id} (scopes: ${record.scopes.join(' ')}).`);
    } else if (sub === 'capabilities') {
      const record = findMailbox(store, args[0]);
      const capabilities = (args[1] ?? '').split(',').filter(Boolean) as Capability[];
      for (const capability of capabilities) assertGrantable(capability);
      if (new Set(capabilities).size !== capabilities.length) throw new ConfigError('Capabilities must be unique.');
      if (capabilities.some(c => !availableCapabilitiesForMailbox(record).includes(c))) throw new ConfigError('Provider consent unavailable. Upgrade this inbox explicitly first.');
      for (const grant of store.listGrants().filter(g => g.mailboxId === record.id && !capabilities.includes(g.capability))) store.removeGrant(grant.clientId, record.id, grant.capability);
      store.updateMailboxConfig(record.id, { ...record.config, capabilities });
      console.log('Inbox capability ceiling updated; removed capabilities lose their grants.');
    } else if (sub === 'list') {
      table(store.listMailboxes().map((item) => ({ id: item.id, address: item.address, provider: item.provider, oauth: item.oauthClient, filter: item.config.filter.enabled ? 'filter:on' : 'filter:OFF' })));
    } else if (sub === 'remove') {
      const record = findMailbox(store, args[0]);
      store.removeMailbox(record.id);
      const revokeNote = record.provider === 'imap'
        ? 'Also revoke the app password on your mail server.'
        : record.provider === 'microsoft'
          ? 'Also revoke access at https://myaccount.microsoft.com or https://account.live.com/consent/Manage'
          : 'Also revoke access at https://myaccount.google.com/permissions';
      console.log(`Removed ${record.address} and its grants. Audit history is kept. ${revokeNote}`);
    } else {
      throw new ConfigError(USAGE);
    }
  } finally {
    store.close();
  }
}

function client(sub: string | undefined, args: string[]): void {
  const store = openStore();
  try {
    if (sub === 'add') {
      if (!args[0]) throw new ConfigError('Usage: mailroom client add <name>');
      const { id, token } = createClient(store, args[0]);
      console.log(`Client ${args[0]} created (${id}). This token is shown once and cannot be recovered:\n\n${token}\n`);
      console.log(`It can see nothing until you run: mailroom grant add ${args[0]} <mailbox>`);
    } else if (sub === 'list') {
      table(store.listClients().map((item) => ({ id: item.id, name: item.name, created: item.createdAt, lastUsed: item.lastUsedAt, status: item.revokedAt ? 'revoked' : 'active' })));
    } else if (sub === 'revoke') {
      const record = findClient(store, args[0]);
      if (!store.revokeClient(record.id)) throw new ConfigError('Client was already revoked.');
      console.log(`Revoked ${record.name}.`);
    } else {
      throw new ConfigError(USAGE);
    }
  } finally {
    store.close();
  }
}

function grant(sub: string | undefined, args: string[]): void {
  const store = openStore();
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { capability: { type: 'string', default: 'read' }, all: { type: 'boolean', default: false } } });
    if (sub === 'list') {
      table(store.listGrants().map((item) => ({ client: item.clientName, mailbox: item.address, capability: item.capability })));
      return;
    }
    if (sub !== 'add' && sub !== 'remove') throw new ConfigError(USAGE);
    const record = findClient(store, positionals[0]);
    const mailboxRecord = findMailbox(store, positionals[1]);
    if (values.all) {
      if (sub !== 'remove' || args.some(a => a.startsWith('--capability'))) throw new ConfigError('--all is only for grant remove without --capability.');
      for (const capability of CAPABILITIES) store.removeGrant(record.id, mailboxRecord.id, capability);
      console.log('Removed all capability grants for this assistant/inbox pair.');
      return;
    }
    if (sub === 'add') {
      assertGrantable(values.capability);
      if (!availableCapabilitiesForMailbox(mailboxRecord).includes(values.capability)) throw new ConfigError('Provider consent unavailable. Explicitly upgrade this inbox first.');
      store.addGrant(record.id, mailboxRecord.id, values.capability);
      console.log(`Granted ${values.capability} on ${mailboxRecord.address} to ${record.name}.`);
    } else {
      if (!store.removeGrant(record.id, mailboxRecord.id, values.capability)) throw new ConfigError('No such grant.');
      console.log(`Removed ${values.capability} on ${mailboxRecord.address} from ${record.name}.`);
    }
  } finally {
    store.close();
  }
}

async function audit(sub: string | undefined, args: string[]): Promise<void> {
  if (sub !== 'tail') throw new ConfigError(USAGE);
  const { values } = parseArgs({ args, options: { n: { type: 'string', short: 'n', default: '20' }, follow: { type: 'boolean', default: false } } });
  const store = openStore();
  let last = 0;
  const print = (limit: number): void => {
    for (const row of store.tailAudit(limit, last)) {
      last = row.id;
      console.log(JSON.stringify(row));
    }
  };
  print(Number(values.n));
  while (values.follow) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    print(1000);
  }
  store.close();
}

function rules(sub: string | undefined, args: string[]): void {
  const store = openStore();
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        id: { type: 'string' },
        field: { type: 'string' },
        pattern: { type: 'string' },
        category: { type: 'string', default: 'custom' },
        description: { type: 'string', default: '' },
      },
    });
    if (sub === 'list' && positionals.length === 0) {
      table(DEFAULT_RULES.map((rule) => ({ id: rule.id, category: rule.category, description: rule.description })));
      return;
    }
    const record = findMailbox(store, positionals[0]);
    const config = record.config;
    const filter = config.filter;
    const value = positionals[1];
    const requireValue = (): string => {
      if (!value) throw new ConfigError(USAGE);
      return value;
    };
    switch (sub) {
      case 'list':
        console.log(`Filter: ${filter.enabled ? 'on' : 'OFF'}\nAllowed senders: ${filter.allowSenders.join(', ') || '(none)'}`);
        console.log(`Report: top senders ${config.report?.omitTopSenders ? 'off' : 'on'}, labels ${config.report?.systemLabelsOnly ? 'system' : 'all'}`);
        table(
          [...DEFAULT_RULES, ...filter.customRules].map((rule) => ({
            id: rule.id,
            category: rule.category,
            state: filter.disabledRules.includes(rule.id) ? 'disabled' : 'enabled',
            description: rule.description,
          })),
        );
        return;
      case 'filter':
        if (value !== 'on' && value !== 'off') throw new ConfigError('Usage: mailroom rules filter <mailbox> on|off');
        filter.enabled = value === 'on';
        break;
      case 'disable':
        if (![...DEFAULT_RULES, ...filter.customRules].some((rule) => rule.id === value)) throw new ConfigError('Unknown rule id. See: mailroom rules list');
        if (!filter.disabledRules.includes(requireValue())) filter.disabledRules.push(requireValue());
        break;
      case 'enable':
        filter.disabledRules = filter.disabledRules.filter((id) => id !== requireValue());
        break;
      case 'add': {
        if (!values.id || !values.field || !values.pattern) throw new ConfigError(`Usage: mailroom rules add <mailbox> --id <id> --field ${RULE_FIELDS.join('|')} --pattern <regex> [--category ${RULE_CATEGORIES.join('|')}]`);
        const rule: FilterRule = {
          id: values.id,
          category: values.category as RuleCategory,
          description: values.description,
          all: [{ field: values.field as RuleField, pattern: values.pattern }],
        };
        validateRule(rule);
        if ([...DEFAULT_RULES, ...filter.customRules].some((item) => item.id === rule.id)) throw new ConfigError('A rule with that id already exists.');
        filter.customRules.push(rule);
        break;
      }
      case 'remove':
        filter.customRules = filter.customRules.filter((rule) => rule.id !== requireValue());
        break;
      case 'report': {
        const report = config.report ?? { omitTopSenders: false, systemLabelsOnly: false };
        const setting = positionals[2];
        if (value === 'top-senders' && (setting === 'on' || setting === 'off')) report.omitTopSenders = setting === 'off';
        else if (value === 'labels' && (setting === 'all' || setting === 'system')) report.systemLabelsOnly = setting === 'system';
        else throw new ConfigError('Usage: mailroom rules report <mailbox> top-senders on|off, or labels all|system');
        config.report = report;
        break;
      }
      case 'allow-sender':
        if (!filter.allowSenders.includes(requireValue().toLowerCase())) filter.allowSenders.push(requireValue().toLowerCase());
        break;
      case 'unallow-sender':
        filter.allowSenders = filter.allowSenders.filter((item) => item !== requireValue().toLowerCase());
        break;
      default:
        throw new ConfigError(USAGE);
    }
    store.updateMailboxConfig(record.id, config);
    console.log(`Updated rules for ${record.address}.`);
  } finally {
    store.close();
  }
}

async function serve(): Promise<void> {
  const running = await startServer({
    paths,
    dashboard: ownerSettings(),
    config: loadServerConfig(),
    encryptionKey: process.env.MAILROOM_ENCRYPTION_KEY,
    oauthClients: loadOAuthClients(paths),
  });
  const stop = (): void => {
    void running.close().then(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

async function main(): Promise<void> {
  const [command, sub, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'owner-key': {
      if (!sub) throw new ConfigError('Usage: mailroom owner-key <private-file>');
      const destination = resolve(sub);
      const repository = resolve(import.meta.dirname, '../..');
      if (destination === repository || destination.startsWith(repository + sep)) throw new ConfigError('Save owner keys outside the repository.');
      const credential = newOwnerCredential();
      writeFileSync(destination, credential.token + '\n', { mode: 0o600, flag: 'wx' });
      console.log('Saved a dedicated dashboard key to the private file. Keep it outside this repository.');
      console.log('MAILROOM_OWNER_TOKEN_HASH=' + credential.hash);
      return;
    }
    case 'init':
      return init();
    case 'serve':
      return serve();
    case 'mailbox':
      return mailbox(sub, rest);
    case 'client':
      return client(sub, rest);
    case 'grant':
      return grant(sub, rest);
    case 'audit':
      return audit(sub, rest);
    case 'rules':
      return rules(sub, rest);
    default:
      console.log(USAGE);
      if (command && command !== 'help' && command !== '--help') process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  // Our own messages never contain token values or upstream response bodies.
  console.error(err instanceof Error ? err.message : 'Failed.');
  process.exitCode = 1;
});
