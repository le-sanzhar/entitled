# Entitled — Devpost draft

**Tagline:** Paid, should have, has access: Entitled finds the gap and helps support fix it in Jira.

**Category:** Apps for Business Teams. **Bonus:** Rovo agent.

## Inspiration

Subscription and course businesses keep three records of the same customer: the payment system, the price list, and the product's admin panel. When they disagree, it shows up in two ways. A customer writes "I paid but I still don't have access", and an agent compares the three records by hand. Or nobody writes anything: a refunded customer keeps Premium, an ended subscription stays active. We wanted one place in Jira that compares the three records and shows both kinds of gap.

## What it does

Entitled compares what the customer **paid** (payments, refunds, subscription periods), what they **should have** (a catalog: which product gives which plan or course, until when), and what they **have** (access records). It reports mismatches in both directions:

- **Paid, not received**: paid but never granted, a lower plan than paid for, course not enrolled, renewal not applied, paid from a different email.
- **Received, not paid**: refunded or ended but still active, a higher plan than paid for, access with no payment.

For the second group Entitled shows the monthly list price of the access nobody pays for. For a higher plan than paid for, it counts only the difference: paid for Basic at $20, has Premium at $50, so $30. This is revenue at risk, not lost revenue: some of these customers would never pay and simply lose access after the fix.

In Jira:

- **Issue panel.** Entitled finds the customer email in the ticket and shows Paid / Should have / Has access side by side, with the reason, the evidence (which payment, which access record) and a recommended fix that a person confirms.
- **Entitled page.** All mismatches, filtered by direction, a full check and an activity log: who changed what, when, and based on which payment.
- **Rovo agent.** Answers questions in plain language: "what's wrong with this customer?" in a ticket, or "who has access without paying?" for finance, who don't open the app. It uses the engine's results as its source of truth instead of calculating statuses or amounts itself, and it cannot change access.

## What works today, and what doesn't yet

- **Data comes in as CSV.** An administrator pastes three exports: product catalog, payments, customers with their access. Entitled checks every line and reports errors by line number. A demo data set and a second example company are one click away.
- **On imported data, a fix is recorded, not yet verified.** It updates Entitled's copy of the access records and is logged, but it does not change access in the real system: that needs a connector per system, which is the next step. Until then the agent makes the change in their own system. The next import of the access export replaces Entitled's copy with the real state, so if the change was not made there, the mismatch comes back. On the demo course platform a fix changes the access itself.

## How we built it

- **Forge** with UI Kit (issue panel and global page), one resolver, Forge KVS storage, and a `rovo:agent` with two read-only actions.
- **A reconciliation engine** in plain TypeScript, without Forge, I/O or AI. For each resource it picks the single payment that gives the highest plan, and takes the end date from that same payment; the latest end date decides only between payments for the same plan. So "Premium until 31 December" and "Basic until 31 March" mean Premium until 31 December, then Basic. A test covers exactly this case.
- **Fixes.** A fix runs only after a person confirms it. The engine runs again on fresh data first, a repeated click does nothing the second time, and two agents fixing at once can't overwrite each other.
- **A payment from another email is never fixed automatically.** A person confirms that the payment belongs to the ticket's customer, the link is logged, and only then the usual fix is offered.
- **Rights.** Only Jira administrators apply fixes, unless they allow non-admin users. The server checks every change.
- 71 unit tests (Vitest) cover the scenarios, the fix rules, rights, concurrent fixes, storage limits and CSV import.

## Challenges we ran into

- Stateful UI Kit components inside table cells broke React's hook order after a fix. We moved to one confirmation dialog per page and kept table cells stateless.
- Rovo works only on sites where it is enabled, so the agent was tested on a Rovo-enabled developer site.
- We tried Customer Service Management's Entitlements API from Forge. It works, but its entitlement means "a product a customer gets support for", without plans or end dates, so Entitled keeps its own catalog.

## Accomplishments that we're proud of

- One reconciliation engine serves support agents, administrators and finance, so the panel, the Entitled page and the Rovo agent give the same answer.
- Both sides of the problem in one workflow: customers who paid and didn't get access, and access nobody pays for.
- Every recommended fix is backed by evidence, needs a person's approval and is written to the activity log.
- 71 automated tests cover the business rules, edge cases, rights and concurrent fixes.

## What we learned

- The rules for "what should this customer have right now" are where the real decisions are: overlapping payments, refunds, grace periods, emails that don't match. Keeping them in one engine without I/O made them easy to test.
- Forge UI Kit gives native-looking Jira UI quickly, with some rules for state inside tables.

## What's next for Entitled

- Connectors that read payments from Stripe and change access through real admin APIs, so fixes reach the real system.
- Separate statuses for a mismatch: detected, fix recorded, and resolved only after a fresh check on new data confirms it.
- Rights by Jira group or project role, for viewing as well as fixing: today every user who can open Entitled sees the results.
- Scheduled checks and a weekly summary for finance.
- Real-world validation: running it on a subscription business's own exports to see which mismatches are most common.

## Built with

Atlassian Forge, Jira, Jira Service Management, Rovo, UI Kit, Forge KVS, TypeScript, React, Vitest.

## Links

- Install link: https://developer.atlassian.com/console/install/52fbc362-1441-47c7-9d46-263844df1e1b?signature=AYABeARtFH4CzPeWw40tml2NA8wAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBUifv8zIur2Y%2Fmjvu5v1XigAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPcM3tA%2FJTOQrckbWgIBEIA7ld1GpZ3cFkn8hRHlRUKvmtU3q8j2MDq7V4eXToewdH16jHvtNupXiOnJMDgqdrWh8QBo51v8HospHoQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFPK2tNg3Lb0WUXqPnLnCGsAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMmAVIHR76OSUNalmgAgEQgDveigmyT2RlS4Uu4W2S9IQg03nCWVNrARPaeXDFlpcrXi1DRYCZY4JjNaHiP2rMqslV2Fa09ABlS%2FIKlQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEASHcjNsXoIEfexC9aHqlpIMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyCdNmvFPwWShbpPPACARCAO3C5cbwDwD8NSc32wSYvk%2FH130Y3%2FDvnUgMWsczqXa%2BQavgQi0lKvwx4Q0pui3GQpVV%2BGoboKw%2FNEeCeAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHepSEQrGvX8fNi0w%2B75F73%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLd9XMzN6Qq5Q%2FLDraG11Rk53nOSXrlLGLR%2F2avjdlYpwsqd6Froq5VlrrqDXgi0ZqRx%2B00%2FsDF%2FzFK4c4RyjsXIhw%3D&product=jira
- Video: https://youtu.be/PZrFQa0km4o
- Code: https://github.com/le-sanzhar/entitled
