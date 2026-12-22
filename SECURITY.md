# Reporting a vulnerability

Open this repository on GitHub. Under **Security → Advisories**, select **Report a vulnerability** to send a private report. Keep vulnerability details out of public issues and pull requests. [GitHub's reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately) explains who can see the report.

Report issues that can expose mailbox content or credentials, bypass grants or audit checks, change provider state without permission, or disrupt the gateway. The [documented limits](README.md#limits) explain expected behaviour.

Include the version or commit, the affected component, the expected and observed behaviour, and steps to reproduce with synthetic data. Explain what access an attacker would already need and what the issue could expose or change. Remove tokens, mailbox data, OAuth callback URLs and details about your network.
