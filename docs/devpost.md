# Entitled — Devpost draft

**Tagline:** Paid, should have, has access: Entitled finds the gap and helps support fix it in Jira.

**Category:** Apps for Business Teams. **Bonus:** Rovo agent.

## Inspiration

"I paid but I still don't have access" is one of the most common support tickets for any subscription or course business. To answer it, an agent opens the payment system, the price list and the product's admin panel, and compares them by hand. The opposite problem is quieter and costs more: refunds and ended subscriptions that still have access, plans upgraded by mistake. Nobody files a ticket for those, so the revenue is lost.

## What it does

Entitled compares three sources: what the customer **paid** (payments, refunds, subscription periods), what they **should have** (a catalog: which product gives which plan or course, until when), and what they **have** (access records in the customer's service). It finds mismatches in both directions:

- **Paid, not received**: paid but never granted, wrong (lower) plan, course not enrolled, renewal not applied, paid from a different email.
- **Received, not paid**: refunded or ended but still active, a higher plan than paid for, access with no payment at all. Entitled shows the monthly revenue that is not collected.

In Jira:

- **Issue panel.** Entitled finds the customer email in the ticket and shows Paid / Should have / Has access side by side, the mismatch, the reason, the evidence and a one-click fix with a confirmation.
- **Global page.** All mismatches, filters by direction, revenue not collected, a full check, and an activity log: who fixed what, when, based on which payment.
- **Rovo agent "Entitled Assistant".** Explains a customer's access status or lists mismatches, using only the engine's results. It never changes access itself: the fix is always a human decision in the panel.
- **Demo mode.** One click loads fictional payments, a catalog and a demo LMS, and the real engine runs on them. Agents can look up any email, fix things and watch the results change.
- **Your own data.** Administrators paste CSV exports: a product catalog, payments, and customers with their access. Entitled checks every line, explains what is wrong, and runs the same engine on the imported data. An example for a second, fictional company is one click away.

## How we built it

- **Forge** with UI Kit (issue panel and global page), a single resolver, Forge KVS storage, and `rovo:agent` with two read-only actions.
- **A deterministic reconciliation engine** in pure TypeScript with no Forge, no I/O and no AI. It takes payments, catalog, accounts, grants and the current time, and returns mismatches with stable ids, reasons, evidence and recommended actions. Rules: the best plan and latest end date win; a grace period; email matching ignores case.
- **Safe fixes.** A fix runs only after a person confirms it. The engine runs again on fresh data first. Before granting, the payment must belong to the account. The fix is idempotent (double clicks do nothing twice) and logged with the person's Atlassian account.
- **A payment from another email is never auto-fixed.** A person confirms that the payment belongs to the ticket's customer; the link is logged; then the normal grant is offered.
- **An adapter boundary** for the customer's service: grant, revoke, change plan, extend. The demo LMS is one adapter; a real LMS or SaaS admin API would be another.
- 69 unit tests (vitest) cover every scenario, the edge cases, the fix rules, rights, concurrent fixes, storage limits and CSV import.
- **Rights and safety.** Only Jira administrators apply fixes unless they allow support agents; the server checks every change. A short storage lock means two agents fixing at the same moment never overwrite each other.

## Challenges we ran into

- Mixing stateful UI Kit components inside table cells caused React hook-order errors after a fix. We moved to one confirmation dialog per page and kept table cells stateless.
- Rovo is available only on sites where it is enabled, so we tested the agent on a Rovo-enabled developer site.
- We checked Customer Service Management's Entitlements API from Forge. It works, but its entitlement means "a product a customer gets support for", without plan tiers or end dates. So Entitled keeps its own catalog.

## Accomplishments that we're proud of

- The same engine powers the panel, the global page and the Rovo agent, so all three give the same answer.
- Both directions of the problem in one place: support sees unhappy customers, finance sees revenue not collected.
- AI explains, people decide, and every change is logged.

## What we learned

- Forge UI Kit is fast for clean, native-looking Jira UI, with some rules for state inside tables.
- A pure engine with stable ids makes idempotent fixes and an audit trail simple.

## What's next for Entitled

- A Stripe test-mode connector through Forge web triggers, with signature checks and handling of duplicate and out-of-order events.
- Adapters for real LMS and SaaS admin APIs.
- Scheduled checks and a weekly digest for finance.

## Built with

Atlassian Forge, Jira, Jira Service Management, Rovo, UI Kit, Forge KVS, TypeScript, React, Vitest.

## Links

- Install link: https://developer.atlassian.com/console/install/52fbc362-1441-47c7-9d46-263844df1e1b?signature=AYABeARtFH4CzPeWw40tml2NA8wAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBUifv8zIur2Y%2Fmjvu5v1XigAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPcM3tA%2FJTOQrckbWgIBEIA7ld1GpZ3cFkn8hRHlRUKvmtU3q8j2MDq7V4eXToewdH16jHvtNupXiOnJMDgqdrWh8QBo51v8HospHoQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFPK2tNg3Lb0WUXqPnLnCGsAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMmAVIHR76OSUNalmgAgEQgDveigmyT2RlS4Uu4W2S9IQg03nCWVNrARPaeXDFlpcrXi1DRYCZY4JjNaHiP2rMqslV2Fa09ABlS%2FIKlQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEASHcjNsXoIEfexC9aHqlpIMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyCdNmvFPwWShbpPPACARCAO3C5cbwDwD8NSc32wSYvk%2FH130Y3%2FDvnUgMWsczqXa%2BQavgQi0lKvwx4Q0pui3GQpVV%2BGoboKw%2FNEeCeAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHepSEQrGvX8fNi0w%2B75F73%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLd9XMzN6Qq5Q%2FLDraG11Rk53nOSXrlLGLR%2F2avjdlYpwsqd6Froq5VlrrqDXgi0ZqRx%2B00%2FsDF%2FzFK4c4RyjsXIhw%3D&product=jira
- Video: https://youtu.be/PZrFQa0km4o
- Code: https://github.com/le-sanzhar/entitled
