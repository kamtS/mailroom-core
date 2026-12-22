# Contributing

Use Node.js 22.13 or newer and pnpm 11.22.0. From a checkout, run:

```sh
pnpm install --frozen-lockfile
pnpm check
```

The check runs lint, TypeScript checks, a build and tests. Use the fake providers in `test/helpers/` for tests and examples. Keep mail, app passwords, OAuth values and database files outside the checkout. [AGENTS.md](AGENTS.md) documents the invariants to preserve when changing provider or tool behaviour.

For a bug report or pull request, include the behaviour you saw, what you expected and a small example with synthetic data. Permission changes should explain how provider scopes, local inbox ceilings, assistant grants and audit records interact. Use [private vulnerability reporting](SECURITY.md) for security issues.

Project contributions use [AGPL-3.0-only](LICENSE).
