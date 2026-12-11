# Entitled

**Entitled bridges the gap between what customers pay for and what they actually receive: it detects access mismatches and helps support teams resolve them in Jira.**

Demo video (3 min): https://youtu.be/PZrFQa0km4o

A customer writes "I paid but Premium is still not active". A support agent opens the ticket and checks three places: the payment system, the price list, and the product's admin panel. Entitled does this in one view. It compares:

- **Paid**: payments, Stripe-like (subscriptions, one-time purchases, refunds).
- **Should have**: a catalog that says what each product gives (plan tier, course, end date).
- **Has access**: what the customer's service actually granted (a demo LMS in this build).

It finds mismatches in both directions:

| Direction | Example | Who cares |
|---|---|---|
| **Paid, not received** (under) | Paid for Premium, has Basic | Support: an unhappy customer |
| **Received, not paid** (over) | Refunded, still has access | Finance: revenue that is not collected |

Each mismatch has a reason, the evidence it is based on (payment and access record ids), and a recommended fix. A person confirms each fix. The fix is idempotent and logged with the person's name.

Built for Codegeist 2026, category **Apps for Business Teams** (support and finance), with a **Rovo agent**.

## What is in Jira

1. **Issue panel "Entitled"** on any Jira or JSM ticket. It finds the customer email in the ticket text or the reporter and shows Paid / Should have / Has access, every mismatch, and a confirm-to-fix button. "Change customer" looks up any other email.
2. **Global page "Entitled"** (Apps menu). Lists all mismatches with filters (all / paid, not received / received, not paid), shows monthly revenue not collected, runs a full check, and keeps the activity log of every fix.
3. **Demo mode**. "Load demo data" fills fictional payments, a catalog and a demo LMS so that every scenario fires. The real engine runs on this data: there are no prepared answers. "Clear data" removes everything.
   **Your own data**. "Import data" takes pasted CSV files: a product catalog, payments, and customers with their access (for example exports from a payment system and a product's admin panel). "Check" lists every bad line with the reason; "Import" replaces that kind of data and the engine runs on it. Each file has a "Use example" button with a second fictional company.
4. **Who can change what.** Everyone who can open Entitled can see the results. Applying fixes is for Jira administrators. An administrator can switch on "Let non-admin users apply fixes" on the Entitled page: then every user who can open Entitled can apply fixes (there is no separate list of agents yet). Loading or resetting data is always for administrators only. The server checks this on every change; hidden buttons are only a convenience.
5. **Rovo agent "Entitled Assistant"**. Ask "What is the access status for this ticket?" or "Which customers have access they did not pay for?". The agent uses the engine's results as its source of truth and never changes access: fixes are made in the panel with a confirmation.

## Scenarios the engine detects

| # | Reason | Direction | Recommended fix |
|---|---|---|---|
| 1 | Paid, access never granted | under | Grant access |
| 2 | Paid for a higher plan than granted | under | Upgrade |
| 2b | Granted a higher plan than paid for | over | Downgrade |
| 3 | Subscription ended, access remains | over | Remove access |
| 4 | Refunded, access remains | over | Remove access |
| 5 | Paid from an email with no account | under | **Manual review**: a person links the payment to the right account first, then grants |
| 6 | Course bought, enrollment missing | under | Enroll |
| 7 | Subscription renewed, access end date not moved | under | Extend |
| – | Access with no payment at all | over | Remove access |

Rules: the best paid tier and the latest paid end date win; an optional grace period after a subscription ends; email match ignores case and spaces; products that are not in the catalog are ignored; mismatch ids are stable, so the same situation always has the same id.

## Try it (demo)

1. Install the app on a Jira site (link at the end of this file).
2. Open **Apps → Entitled** and click **Load demo data**. You will see 9 mismatches: 5 "Paid, not received" and 4 "Received, not paid", and the monthly revenue not collected.
3. Click a fix, for example **Upgrade to Premium** for maria.chen@example.com. Read the confirmation, click **Confirm**. The mismatch is gone, and the **Activity log** tab shows who did what, when, and based on which payment.
4. Create a ticket whose description mentions a demo customer, for example:
   > Hello, I paid for the Premium plan but my account alex.rivera@example.com still has no access.

   Open the ticket: the **Entitled** panel shows this customer's payments, what they should have, what they have, and the fix.
5. Scenario 5: a ticket mentioning jordan.lee@example.com shows "Paid from another email". Click **Payment is from jordan.lee@example.com**, confirm, then **Grant Premium platform access**.
6. With Rovo on the site: open the chat, pick **Entitled Assistant** and ask "What is the access status for this ticket?".
7. Try data the demo was not built for: **Import data**, pick **1. Product catalog**, click **Use example**, **Check**, **Import**. Do the same for **2. Payments** and **3. Customers and access**, or paste your own CSV. The example finds 5 mismatches for a fictional photo-editing app.
8. Click **Clear data** on the global page to start over.

All demo customers, emails and companies are fictional.

| Demo customer | Situation |
|---|---|
| alex.rivera@example.com | Paid for Premium, no access |
| maria.chen@example.com | Paid for Premium, has Basic |
| tom.becker@example.com | Subscription ended, still has access |
| lena.novak@example.com | Refunded, still has access |
| jordan.lee@example.com | Paid from j.lee.personal@example.net |
| priya.shah@example.com | Bought a course, not enrolled |
| omar.haddad@example.com | Renewed, end date not moved |
| sofia.rossi@example.com | Pays for Basic, has Premium |
| daniel.kim@example.com | Has access, never paid |
| emma.wilson@example.com, lucas.martin@example.com, nina.petrova@example.com | No problems |

## Architecture

```
Jira ticket / Apps page / Rovo chat
        |                 |
   UI Kit (React)     Rovo actions (GET, read-only)
        |                 |
        +---- Forge resolver (src/index.ts) ----+
                         |
              EntitledService (src/backend/service.ts)
              - loads data, runs the engine
              - confirmed, idempotent fixes + activity log
                 |                         |
     Reconciliation engine          ServiceAdapter
     (src/engine, pure TS,          (src/backend/adapter.ts)
      no Forge, no I/O, no AI)       demo LMS on Forge storage
                 |
        Forge KVS storage: catalog, payments, demo LMS, fixes, log
```

- **Engine** (`src/engine/reconcile.ts`): one pure function `reconcile(input) -> { mismatches, totals }`. The current time is passed in, so the same input always gives the same output. 20 unit tests cover each scenario and edge case.
- **Storage** (`src/backend/store.ts`): Forge KVS. Long lists (payments, accounts, access records, activity log) are split into chunks below the 240 KiB value limit; tests run with that limit and thousands of records.
- **Service** (`src/backend/service.ts`): the business rules around the engine.
  - A fix runs only with `confirmed: true` from the UI, and only for a mismatch that still exists when the engine runs again on fresh data.
  - Before access is granted, the payment must come from the account's email or from an email a person linked to it.
  - A repeated click or request does not apply the fix twice. Changes take a short storage lock, so two agents fixing different customers at the same moment never overwrite each other.
  - The person's rights are checked on the server (`src/backend/access.ts`): Jira administrators, or every user if an administrator allowed non-admin users.
  - Every fix is written to the activity log with the Atlassian account id of the person.
- **Adapter** (`src/backend/adapter.ts`): the boundary to the customer's own service (grant, revoke, change tier, extend). This build ships a demo LMS. A real LMS or SaaS admin API would be one more adapter.
- **UI** (`src/frontend/main-ui-kit`): Forge UI Kit, native rendering.
- **Rovo** (`manifest.yml`, `rovo:agent` + two `action` modules): `get-access-status` (by email or by the ticket in context) and `find-mismatches` (by direction). Both return the engine's structured results and the rule that the agent never changes access.
- **Permissions**: `read:jira-work` (read the ticket's reporter and description, and check whether the user is a Jira administrator) and `storage:app`. No external network access.

## Develop

Requirements: Node.js 22 or 24 and the Forge CLI (`npm i -g @forge/cli`), logged in with `forge login`.

```bash
npm install
npm test            # engine and service unit tests (vitest)
npm run typecheck   # TypeScript
forge lint
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
```

The Rovo agent appears only on sites where Rovo is enabled.

## Built during Codegeist 2026

All of this repository was created after 27 October 2026: the Forge app, the engine and its tests, the demo data, the UI, the Rovo agent and this documentation.

What we checked before building (`docs/stage2-risks.md`):
- Customer Service Management's Entitlements API works from Forge. Its entitlement is "which product a customer gets support for", without dates or plan tiers, so Entitled keeps its own catalog.
- The Rovo agent module works on a site with Rovo enabled.

## What is next

- A Stripe test-mode connector: webhooks through a Forge web trigger with signature checks, duplicate and out-of-order event handling.
- Adapters for real services (LMS, SaaS admin APIs).
- Scheduled full checks with a digest for finance.

## Install

Install the app on your Jira Cloud site (a site administrator installs it): [install link](https://developer.atlassian.com/console/install/52fbc362-1441-47c7-9d46-263844df1e1b?signature=AYABeARtFH4CzPeWw40tml2NA8wAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBUifv8zIur2Y%2Fmjvu5v1XigAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDPcM3tA%2FJTOQrckbWgIBEIA7ld1GpZ3cFkn8hRHlRUKvmtU3q8j2MDq7V4eXToewdH16jHvtNupXiOnJMDgqdrWh8QBo51v8HospHoQAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFPK2tNg3Lb0WUXqPnLnCGsAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMmAVIHR76OSUNalmgAgEQgDveigmyT2RlS4Uu4W2S9IQg03nCWVNrARPaeXDFlpcrXi1DRYCZY4JjNaHiP2rMqslV2Fa09ABlS%2FIKlQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEASHcjNsXoIEfexC9aHqlpIMAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyCdNmvFPwWShbpPPACARCAO3C5cbwDwD8NSc32wSYvk%2FH130Y3%2FDvnUgMWsczqXa%2BQavgQi0lKvwx4Q0pui3GQpVV%2BGoboKw%2FNEeCeAgAAAAAMAAAQAAAAAAAAAAAAAAAAAHepSEQrGvX8fNi0w%2B75F73%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLd9XMzN6Qq5Q%2FLDraG11Rk53nOSXrlLGLR%2F2avjdlYpwsqd6Froq5VlrrqDXgi0ZqRx%2B00%2FsDF%2FzFK4c4RyjsXIhw%3D&product=jira).

Then open **Apps → Entitled** in Jira and click **Load demo data**.

## Privacy and support

- Privacy policy: [docs/privacy.md](docs/privacy.md)
- Questions and bug reports: [GitHub Issues](https://github.com/le-sanzhar/entitled/issues)
