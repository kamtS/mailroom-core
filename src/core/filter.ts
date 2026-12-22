import type { MailMessage } from './types.js';

export const RULE_FIELDS = ['sender', 'subject', 'body', 'attachment'] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_CATEGORIES = ['password_reset', 'one_time_code', 'security_alert', 'financial', 'identity', 'custom'] as const;
export type RuleCategory = (typeof RULE_CATEGORIES)[number];

export interface RuleCondition {
  field: RuleField;
  /** Case-insensitive regular expression source. */
  pattern: string;
}

export interface FilterRule {
  id: string;
  category: RuleCategory;
  description: string;
  /** All conditions must match for the rule to fire. */
  all: RuleCondition[];
}

export interface FilterConfig {
  enabled: boolean;
  disabledRules: string[];
  customRules: FilterRule[];
  /** Exact addresses or "@domain" entries that never trigger the filter. */
  allowSenders: string[];
}

export const DEFAULT_FILTER_CONFIG: FilterConfig = { enabled: true, disabledRules: [], customRules: [], allowSenders: [] };

/** Everything returned to a client must be scanned, so this also bounds returned body length. */
export const MAX_SCAN_CHARS = 100_000;

const r = (id: string, category: RuleCategory, description: string, ...all: [RuleField, string][]): FilterRule => ({
  id,
  category,
  description,
  all: all.map(([field, pattern]) => ({ field, pattern })),
});

const SIGNIN = String.raw`(?:verification|verify|security|confirmation|login|log[- ]?in|sign[- ]?in|one[- ]time|single[- ]use|auth(?:entication|orization)?|access|2fa|mfa|otp)`;
const SECRET_WORD = String.raw`(?:pass(?:word|code|phrase)|pin|credentials?)`;
const WS = String.raw`\s{1,8}`;
/** Letter and digit groups joined by a hyphen, with at least one digit: ABC-123. */
const ALNUM_CODE = String.raw`\b(?=[A-Z0-9-]{0,17}\d)[A-Z0-9]{2,8}-[A-Z0-9]{2,8}\b`;
const TRANSLATED = String.raw`\bcode\s+de\s+(?:v[ée]rification|s[ée]curit[ée]|connexion)\b|\bmot\s+de\s+passe\b|\bpasswort\b|\bkennwort\b|\b(?:verifizierungs|best[äa]tigungs|sicherheits)code\b|\bc[óo]digo\s+de\s+(?:verificaci[óo]n|seguridad|acceso)\b|\bcontrase[ñn]a\b`;
const BANK_DOMAINS = [
  'commbank\\.com\\.au', 'cba\\.com\\.au', 'anz\\.com(?:\\.au)?', 'westpac\\.com\\.au', 'nab\\.com\\.au', 'ing\\.com\\.au', 'macquarie\\.com(?:\\.au)?',
  'bendigobank\\.com\\.au', 'suncorp\\.com\\.au', 'stgeorge\\.com\\.au', 'bankwest\\.com\\.au', 'ubank\\.com\\.au', 'up\\.com\\.au',
  'chase\\.com', 'bankofamerica\\.com', 'wellsfargo\\.com', 'citi(?:bank)?\\.com', 'capitalone\\.com', 'americanexpress\\.com', 'aexp\\.com',
  'hsbc\\.[a-z.]+', 'barclays\\.[a-z.]+', 'lloydsbank\\.[a-z.]+', 'natwest\\.com', 'santander\\.[a-z.]+', 'schwab\\.com', 'fidelity\\.com', 'vanguard\\.com(?:\\.au)?',
  'paypal\\.[a-z.]+', 'wise\\.com', 'revolut\\.com', 'stripe\\.com', 'coinbase\\.com', 'binance\\.com', 'kraken\\.com',
  'ato\\.gov\\.au', 'irs\\.gov', 'hmrc\\.gov\\.uk', 'my\\.gov\\.au', 'servicesaustralia\\.gov\\.au',
].join('|');

/**
 * Biased towards withholding: a false positive hides a message from an assistant,
 * while a false negative hands it a credential. Every pattern must stay linear,
 * so gaps are bounded with {n,m} rather than `.*`.
 */
export const DEFAULT_RULES: readonly FilterRule[] = [
  r('password-reset-subject', 'password_reset', 'Passwords or PIN resets in the subject', ['subject', String.raw`\bpass(?:word|code|phrase)s?\b|\b(?:reset|recover|forgot(?:ten)?|change|update)\w{0,4}\b.{0,30}\b${SECRET_WORD}\b|\b${SECRET_WORD}\b.{0,30}\b(?:reset|recovery|changed|updated|expir)|\baccount\s+recovery\b`]),
  r('password-reset-body', 'password_reset', 'Password reset wording in the body', ['body', String.raw`\b(?:reset|recover|change)${WS}(?:your|the|my)${WS}(?:\w{1,20}${WS})?${SECRET_WORD}\b|\bpassword${WS}(?:reset|recovery)\b|\bforgot${WS}(?:your|the|my)${WS}password\b`]),
  r('otp-subject', 'one_time_code', 'Verification or one-time code in the subject', ['subject', String.raw`\b${SIGNIN}\b.{0,25}\b(?:code|pin|passcode|token)\b|\b\d{4,8}\b.{0,20}\b(?:is\s+your|code)\b|\bcode\b.{0,15}\b\d{4,8}\b|\b(?:otp|2fa|mfa)\b`]),
  r('otp-body', 'one_time_code', 'One-time code wording in the body', ['body', String.raw`\bcode\b.{0,40}\b\d{4,8}\b|\b\d{4,8}\b.{0,40}\bcode\b|\b\d{4,8}\b${WS}is${WS}your\b|\bone[- ]time${WS}(?:pass(?:word|code)|code|pin)\b|\bcode${WS}(?:is|expires)\b.{0,30}\bminutes?\b`]),
  r('otp-split-body', 'one_time_code', 'Codes split with a space or hyphen', ['body', String.raw`\b(?:use|enter|type|code)\b.{0,40}\b\d{3}[ -]\d{3,4}\b|\b\d{3}[ -]\d{3,4}\b.{0,40}\b(?:sign[- ]?in|log[- ]?in|verify|confirm|code)\b`]),
  r('otp-alnum-body', 'one_time_code', 'Alphanumeric codes', ['body', String.raw`\bcode\b.{0,40}${ALNUM_CODE}|\bcode(?:${WS}is|:)\s{0,8}(?=[A-Z0-9]{0,7}\d)[A-Z0-9]{5,8}\b`]),
  r('magic-link', 'one_time_code', 'Sign-in links and confirmation requests in the subject', ['subject', String.raw`\bmagic\s+link\b|\b(?:sign|log)[- ]?in\b|\bconfirm\s+your\s+(?:\w{1,20}\s+)?(?:account|email|sign[- ]?in|login|identity)\b|\bverify\s+your\s+(?:\w{1,20}\s+)?(?:account|email|login|device|identity)\b`]),
  r('magic-link-body', 'one_time_code', 'Sign-in links in the body', ['body', String.raw`\b(?:link|button|url)\b.{0,40}\b(?:sign|log)[- ]?in\b|\b(?:sign|log)[- ]?in\b.{0,80}\bexpires?\b`]),
  r('translated-credentials', 'one_time_code', 'Common translations of code and password wording', ['subject', TRANSLATED]),
  r('translated-credentials-body', 'one_time_code', 'Common translations of code and password wording', ['body', TRANSLATED]),
  r('security-alert-subject', 'security_alert', 'Security alerts in the subject', ['subject', String.raw`\bsecurity\s+(?:alert|notice|notification|warning|code)\b|\bnew\s+(?:sign[- ]?in|login|device)\b|\b(?:suspicious|unusual|unrecogni[sz]ed)\s+(?:\w{1,20}\s+)?(?:activity|sign[- ]?in|login|access)\b|\baccount\s+(?:\w{1,20}\s+)?(?:compromised|locked|suspended|recovery)\b|\b(?:two[- ]factor|2[- ]step)\b`]),
  r('security-alert-sender', 'security_alert', 'Known account-security senders', ['sender', String.raw`\bno-reply@accounts\.google\.com\b|@accountprotection\.microsoft\.com\b|\baccount-security[\w.-]{0,40}@|\bsecurity(?:-noreply|-alert[s]?)?@`]),
  r('bank-sender', 'financial', 'Banks, payment platforms and tax agencies', ['sender', String.raw`@(?:[\w-]{1,63}\.){0,8}(?:${BANK_DOMAINS})(?=[\s>,;)]|$)`]),
  r('financial-subject', 'financial', 'Banking and statement wording in the subject', ['subject', String.raw`\be-?statements?\b|\b(?:your|monthly|annual|bank|account|credit\s+card|card)\s+statements?\b|\bstatement\s+(?:is\s+)?(?:available|ready)\b|\b(?:wire|bank)\s+transfer\b|\bdirect\s+debit\b|\b(?:account|card)\s+ending\b|\bpayslip\b|\btax\s+(?:return|assessment|notice)\b`]),
  r('financial-body', 'financial', 'Account identifiers in the body', ['body', String.raw`\bBSB\b.{0,30}\d{3}[- ]?\d{3}\b|\bIBAN\b.{0,10}[A-Z]{2}\d{2}|\b(?:routing|sort\s+code)\b.{0,30}\d{2}|\b(?:account|card)\s+(?:number|ending(?:\s+in)?)\b.{0,30}\d{4}\b`]),
  r('identity-subject', 'identity', 'Identity documents and verification in the subject', ['subject', String.raw`\bpassport\b|\bdriver'?s?\s+licen[cs]e\b|\bmedicare\b|\bsocial\s+security\b|\bSSN\b|\btax\s+file\s+number\b|\bTFN\b|\bidentity\s+(?:verification|document|check)\b|\bKYC\b|\bverify\s+your\s+identity\b`]),
  r('identity-body', 'identity', 'Identity numbers in the body', ['body', String.raw`\b(?:ssn|social\s+security)\b.{0,30}\d{3}-?\d{2}-?\d{4}\b|\b(?:tax\s+file\s+number|TFN)\b.{0,30}\d{3}\s?\d{3}\s?\d{3}\b|\bpassport\s+(?:number|no\.?)\b.{0,20}[A-Z0-9]{6,9}\b`]),
  r('sensitive-attachment', 'identity', 'Identity and financial document filenames', ['attachment', String.raw`passport|driver.{0,3}licen[cs]e|bank.{0,3}statement|tax.{0,3}return|payslip|pay.{0,3}stub|\bw-?2\b|\b1099\b|birth.{0,3}certificate`]),
];

interface CompiledRule {
  rule: FilterRule;
  conditions: { field: RuleField; regex: RegExp }[];
}

export interface FilterInput {
  sender: string;
  subject?: string;
  /** Headers of embedded messages, which count like the message's own. */
  nestedSenders?: string[];
  nestedSubjects?: string[];
  body?: string;
  attachments?: string[];
}

const QUOTED_HEADER = /^[ \t>*_]{0,20}(from|sender|reply-to|subject)[*_]{0,2}:[ \t*_]{0,8}([^\n]{0,300})$/gim;

/** `From:` and `Subject:` lines quoted in a forward count as headers too. */
function quotedHeaders(body: string): { senders: string; subjects: string } {
  const senders: string[] = [];
  const subjects: string[] = [];
  for (const match of body.matchAll(QUOTED_HEADER)) {
    (match[1]?.toLowerCase() === 'subject' ? subjects : senders).push(match[2] as string);
  }
  return { senders: senders.join('\n'), subjects: subjects.join('\n') };
}

function senderAddress(sender: string): string {
  const match = /<([^<>]+)>\s*$/.exec(sender);
  return (match?.[1] ?? sender).trim().toLowerCase();
}

function compileRule(rule: FilterRule): CompiledRule {
  if (rule.all.length === 0) throw new Error(`Filter rule ${rule.id} has no conditions.`);
  return {
    rule,
    conditions: rule.all.map((condition) => ({ field: condition.field, regex: new RegExp(condition.pattern, 'is') })),
  };
}

/**
 * Rejects a quantified group that holds a quantifier, such as `(a+)+`, the classic
 * catastrophic-backtracking shape. Overlapping alternation like `(a|a)+` is not
 * caught. Conservative by design: `(a{3})+` is safe but refused too.
 */
export function hasNestedQuantifier(pattern: string): boolean {
  const groups = [false];
  let closedGroupQuantified = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    const wasGroup = closedGroupQuantified;
    closedGroupQuantified = false;
    if (ch === '\\') {
      i += 1;
    } else if (ch === '[') {
      for (i += 1; i < pattern.length && pattern[i] !== ']'; i++) if (pattern[i] === '\\') i += 1;
    } else if (ch === '(') {
      groups.push(false);
    } else if (ch === ')') {
      const inner = groups.pop() ?? false;
      closedGroupQuantified = inner;
      if (inner && groups.length > 0) groups[groups.length - 1] = true;
    } else {
      const brace = ch === '{' ? /^\{\d+(?:,\d*)?\}/.exec(pattern.slice(i, i + 24))?.[0] : undefined;
      if (ch === '*' || ch === '+' || brace) {
        if (wasGroup) return true;
        groups[groups.length - 1] = true;
        if (brace) i += brace.length - 1;
      }
    }
  }
  return false;
}

export function validateRule(rule: FilterRule): void {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(rule.id)) throw new Error('Rule id must be lower-case letters, digits and hyphens.');
  if (!RULE_CATEGORIES.includes(rule.category)) throw new Error(`Unknown category. Use one of: ${RULE_CATEGORIES.join(', ')}.`);
  for (const condition of rule.all) {
    if (!RULE_FIELDS.includes(condition.field)) throw new Error(`Unknown field. Use one of: ${RULE_FIELDS.join(', ')}.`);
    if (condition.pattern.length > 500) throw new Error('Pattern is too long (500 characters maximum).');
    if (hasNestedQuantifier(condition.pattern)) throw new Error('Pattern has a nested quantifier, which risks catastrophic backtracking.');
    try {
      new RegExp(condition.pattern, 'is');
    } catch {
      throw new Error('Pattern is not a valid regular expression.');
    }
  }
  compileRule(rule);
}

export class SensitiveFilter {
  private readonly rules: CompiledRule[];
  private readonly senderRules: CompiledRule[];
  private readonly allowAddresses: Set<string>;
  private readonly allowDomains: Set<string>;
  private readonly enabled: boolean;

  /** Throws on an invalid rule: callers must fail closed rather than serve mail unfiltered. */
  constructor(config: FilterConfig) {
    this.enabled = config.enabled;
    const disabled = new Set(config.disabledRules);
    this.rules = [...DEFAULT_RULES, ...config.customRules].filter((rule) => !disabled.has(rule.id)).map(compileRule);
    this.senderRules = this.rules.filter((rule) => rule.conditions.every((condition) => condition.field === 'sender'));
    const allow = config.allowSenders.map((entry) => entry.toLowerCase());
    this.allowDomains = new Set(allow.filter((entry) => entry.startsWith('@')));
    this.allowAddresses = new Set(allow.filter((entry) => !entry.startsWith('@')));
  }

  private allowed(sender: string): boolean {
    const address = senderAddress(sender);
    return this.allowAddresses.has(address) || this.allowDomains.has(address.slice(address.lastIndexOf('@')));
  }

  /** Returns the id of the first matching rule, or null if the content may be shown. */
  match(input: FilterInput): string | null {
    const nestedSenders = input.nestedSenders ?? [];
    // An allowed outer sender must not excuse a bank message forwarded inside it.
    if (!this.enabled || [input.sender, ...nestedSenders].every((sender) => this.allowed(sender))) return null;
    const body = (input.body ?? '').slice(0, MAX_SCAN_CHARS);
    const quoted = quotedHeaders(body);
    const haystacks: Record<RuleField, string[]> = {
      sender: [input.sender, ...nestedSenders, quoted.senders],
      subject: [input.subject ?? '', ...(input.nestedSubjects ?? []), quoted.subjects],
      body: [body],
      attachment: input.attachments ?? [],
    };
    for (const { rule, conditions } of this.rules) {
      if (conditions.every(({ field, regex }) => haystacks[field].some((value) => regex.test(value)))) return rule.id;
    }
    return null;
  }

  isWithheld(message: MailMessage): boolean {
    return (
      this.match({
        sender: message.from,
        subject: message.subject,
        nestedSenders: message.nestedSenders,
        nestedSubjects: message.nestedSubjects,
        body: message.bodyText,
        attachments: [...message.attachments.map((attachment) => attachment.filename), ...(message.unlistedAttachmentNames ?? [])],
      }) !== null
    );
  }

  /** Metadata-only decision for aggregates, which never see subject or body. */
  isSenderWithheld(sender: string): boolean {
    if (!this.enabled || this.allowed(sender)) return false;
    return this.senderRules.some(({ conditions }) => conditions.every(({ regex }) => regex.test(sender)));
  }
}
