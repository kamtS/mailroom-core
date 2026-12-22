import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER_CONFIG, DEFAULT_RULES, SensitiveFilter, hasNestedQuantifier, validateRule, type FilterConfig } from '../src/core/filter.js';

const filter = new SensitiveFilter(DEFAULT_FILTER_CONFIG);
const config = (over: Partial<FilterConfig>): FilterConfig => ({ ...DEFAULT_FILTER_CONFIG, ...over });

describe('default rules withhold', () => {
  it.each([
    ['password reset subject', { sender: 'a@b.com', subject: 'Reset your password' }],
    ['forgotten password', { sender: 'a@b.com', subject: 'Forgot your password?' }],
    ['password changed', { sender: 'a@b.com', subject: 'Your password was changed' }],
    ['reset wording in body', { sender: 'a@b.com', subject: 'Hello', body: 'Click here to reset your password.' }],
    ['verification code subject', { sender: 'a@b.com', subject: 'Your verification code' }],
    ['code digits in subject', { sender: 'a@b.com', subject: '482910 is your code' }],
    ['login code body', { sender: 'a@b.com', subject: 'Hi', body: 'Your login code: 482910' }],
    ['one-time passcode body', { sender: 'a@b.com', subject: 'Hi', body: 'Use this one-time passcode to continue' }],
    ['magic link', { sender: 'a@b.com', subject: 'Your magic link' }],
    ['security alert', { sender: 'a@b.com', subject: 'Security alert' }],
    ['new sign-in', { sender: 'a@b.com', subject: 'New sign-in from Chrome on Mac' }],
    ['suspicious activity', { sender: 'a@b.com', subject: 'Suspicious activity on your account' }],
    ['google account sender', { sender: 'Google <no-reply@accounts.google.com>', subject: 'Hello' }],
    ['bank sender', { sender: 'CommBank <NetBank@notifications.commbank.com.au>', subject: 'Hello' }],
    ['payment platform sender', { sender: 'service@paypal.com.au', subject: 'You sent a payment' }],
    ['statement subject', { sender: 'a@b.com', subject: 'Your bank statement is ready' }],
    ['card number body', { sender: 'a@b.com', subject: 'Hi', body: 'Your card ending in 4242 was charged' }],
    ['BSB in body', { sender: 'a@b.com', subject: 'Invoice', body: 'Pay to BSB 062-000 account 1234' }],
    ['passport subject', { sender: 'a@b.com', subject: 'Your passport renewal' }],
    ['SSN in body', { sender: 'a@b.com', subject: 'Hi', body: 'My SSN is 123-45-6789' }],
    ['sensitive filename', { sender: 'a@b.com', subject: 'Docs', attachments: ['Passport-scan.pdf'] }],
  ])('%s', (_label, input) => {
    expect(filter.match(input)).not.toBeNull();
  });
});

describe('recall (poc1)', () => {
  const sender = 'no-reply@service.example';

  it.each([
    'Your code: 482913',
    'Enter this code to continue: 482913',
    'Use 482 913 to sign in.',
    'Your login code is ABC-123',
    'Your code is A1B2C3',
    'We received a request to reset the password for your account.',
    'Click this link to sign in to your account. It expires in 15 minutes.',
    '482913 is your code',
    'Please reset my password',
    'To reset the PIN on your card, follow these steps',
  ])('body: %s', (body) => {
    expect(filter.match({ sender, subject: 'Hello', body })).not.toBeNull();
  });

  it.each([
    'Password assistance',
    'Sign in to Slack',
    'Reset your PIN',
    'Your eStatement is available',
    'Your Amazon security code',
    'Your sign-in code',
    'Confirm your account',
    'Verify your email',
    'Your statement',
    'Votre code de v\u00e9rification',
    'Passwort zur\u00fccksetzen',
  ])('subject: %s', (subject) => {
    expect(filter.match({ sender, subject })).not.toBeNull();
  });

  it.each([
    'Chase <alerts@chase.com> (Alerts)',
    'alerts@chase.com, other@example.com',
    'CommBank <NetBank@notify.commbank.com.au>',
    'Accounts <security@mail.example>',
    'Google <no-reply@accounts.google.com>',
  ])('sender: %s', (from) => {
    expect(filter.match({ sender: from })).not.toBeNull();
  });
});

describe('nested and quoted headers', () => {
  it('filters over the headers of embedded messages', () => {
    expect(filter.match({ sender: 'a@example.com', subject: 'FYI', nestedSenders: ['alerts@chase.com'] })).toBe('bank-sender');
    expect(filter.match({ sender: 'a@example.com', subject: 'FYI', nestedSubjects: ['Security alert: new sign-in'] })).not.toBeNull();
  });

  it.each([
    'Fwd below\n\n---------- Forwarded message ---------\nFrom: Chase <alerts@chase.com>\nDate: Mon\nSubject: hello',
    '> From: alerts@chase.com\n> Date: Mon',
    '*From:* Bank <alerts@chase.com>',
    'Subject: Security alert\nnothing else',
    '> Subject: Your eStatement is available',
  ])('scans quoted headers in the body: %j', (body) => {
    expect(filter.match({ sender: 'a@example.com', subject: 'Fwd', body })).not.toBeNull();
  });

  it('an allowed outer sender does not excuse a nested bank sender', () => {
    const tuned = new SensitiveFilter(config({ allowSenders: ['@example.com'] }));
    expect(tuned.match({ sender: 'a@example.com', subject: 'FYI', nestedSenders: ['alerts@chase.com'] })).not.toBeNull();
    expect(tuned.match({ sender: 'a@example.com', subject: 'Reset your password' })).toBeNull();
  });
});

describe('filter timing on hostile bodies', () => {
  it.each([
    ['digits and spaces', '1234 '.repeat(20_000)],
    ['spaces after digits', '1234' + ' '.repeat(99_990)],
    ['code then spaces', ('code' + ' '.repeat(50)).repeat(1800)],
    ['repeated keywords', 'verification code '.repeat(5500)],
    ['reset then spaces', ('reset' + ' '.repeat(100)).repeat(950)],
    ['whitespace lines', 'reset\n \n '.repeat(10_000)],
    ['quoted header lines', 'From: x\n'.repeat(12_500)],
    ['header-like prefixes', '>'.repeat(100_000)],
    ['alphanumeric runs', 'code AB-'.repeat(12_500)],
    ['split digits', '123 456 '.repeat(12_500)],
    ['the word code', 'code '.repeat(20_000)],
    ['hyphen runs', '-'.repeat(100_000)],
  ])('%s stays under 100ms', (_label, body) => {
    // A deliberately non-matching subject and sender keep every rule running.
    const started = performance.now();
    new SensitiveFilter(config({ disabledRules: [] })).match({ sender: 'a@b.example', subject: 'x', body });
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('default rules leave ordinary mail alone', () => {
  it.each([
    ['meeting', { sender: 'a@b.com', subject: 'Lunch on Friday?', body: 'Shall we meet at noon?' }],
    ['code review', { sender: 'notifications@github.com', subject: 'Please review my code', body: 'Comments on line 482910' }],
    ['a statement of fact', { sender: 'a@b.com', subject: 'A statement from the team' }],
    ['newsletter', { sender: 'news@substack.com', subject: 'This week in AI', body: 'Security research round-up and more' }],
    ['lookalike bank domain', { sender: 'a@notchase.com', subject: 'Hello' }],
    ['invoice pdf', { sender: 'a@b.com', subject: 'Invoice 12', attachments: ['invoice-12.pdf'] }],
  ])('%s', (_label, input) => {
    expect(filter.match(input)).toBeNull();
  });
});

describe('nested quantifiers', () => {
  it.each(['(a+)+', '(a*)*', '(?:a+b?)*', '((a+))+', '(a{1,3}){2,}', '(a+)*$', '(x|y+)+'])('refuses %s', (pattern) => {
    expect(hasNestedQuantifier(pattern)).toBe(true);
    expect(() => validateRule({ id: 'x', category: 'custom', description: '', all: [{ field: 'body', pattern }] })).toThrow(/nested quantifier/);
  });

  it.each(['@hr\\.example$', '(?:foo|bar)+', '[(+]+', '\\(a+\\)+', '(abc)+', 'a+b*c{2,3}', '(a+)b', '(a+)?', '[)]+'])('allows %s', (pattern) => {
    expect(hasNestedQuantifier(pattern)).toBe(false);
  });
});

describe('configuration', () => {
  const reset = { sender: 'Acme <ops@acme.com>', subject: 'Reset your password' };

  it('can be turned off per mailbox', () => {
    expect(new SensitiveFilter(config({ enabled: false })).match(reset)).toBeNull();
  });

  it('can disable one rule while others still fire', () => {
    const tuned = new SensitiveFilter(config({ disabledRules: ['password-reset-subject'] }));
    expect(tuned.match(reset)).toBeNull();
    expect(tuned.match({ sender: 'a@b.com', subject: 'Security alert' })).toBe('security-alert-subject');
  });

  it('honours allow-listed addresses and domains', () => {
    expect(new SensitiveFilter(config({ allowSenders: ['ops@acme.com'] })).match(reset)).toBeNull();
    expect(new SensitiveFilter(config({ allowSenders: ['@acme.com'] })).match(reset)).toBeNull();
    expect(new SensitiveFilter(config({ allowSenders: ['@other.com'] })).match(reset)).not.toBeNull();
  });

  it('applies custom rules, requiring all conditions', () => {
    const tuned = new SensitiveFilter(
      config({
        customRules: [
          { id: 'hr', category: 'custom', description: '', all: [{ field: 'sender', pattern: '@hr\\.example$' }, { field: 'subject', pattern: 'salary' }] },
        ],
      }),
    );
    expect(tuned.match({ sender: 'a@hr.example', subject: 'Salary review' })).toBe('hr');
    expect(tuned.match({ sender: 'a@hr.example', subject: 'Picnic' })).toBeNull();
  });

  it('fails closed on an invalid stored rule', () => {
    const bad = config({ customRules: [{ id: 'bad', category: 'custom', description: '', all: [{ field: 'body', pattern: '(' }] }] });
    expect(() => new SensitiveFilter(bad)).toThrow();
  });

  it('validates rules supplied by the owner', () => {
    expect(() => validateRule({ id: 'Bad Id', category: 'custom', description: '', all: [] })).toThrow();
    expect(() => validateRule({ id: 'ok', category: 'custom', description: '', all: [{ field: 'body', pattern: '[' }] })).toThrow();
    expect(DEFAULT_RULES.length).toBeGreaterThan(10);
    expect(() => new SensitiveFilter(DEFAULT_FILTER_CONFIG)).not.toThrow();
  });
});
