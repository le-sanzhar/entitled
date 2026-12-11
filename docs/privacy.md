# Entitled — Privacy policy

_Last updated: December 2026_

Entitled is a Forge app for Jira, built for Atlassian Codegeist 2026. It runs entirely on Atlassian's Forge platform. It has no servers of its own and makes no requests outside Atlassian.

## What the app reads

- When you open the Entitled panel on a ticket, the app reads the ticket's description and reporter to find the customer's email address. It uses them only to show that customer's records and does not store them.
- Before a change, the app asks Jira whether the current user is a Jira administrator. The answer is not stored.

## What the app stores

The app stores this data in Forge storage, which Atlassian hosts. It is kept per site and per installation:

- A product catalog, payment records and service accounts with access records. This is either fictional demo data created by "Load demo data", or data an administrator imported with "Import data".
- An activity log of fixes: when each fix was made, what changed, which customer email and records it concerned, and the Atlassian account ID of the person who confirmed it.
- Payer emails that a person linked to an account.
- One setting: whether non-admin users, not only Jira administrators, may apply fixes.

The app does not store tickets, comments or Jira user profiles. It does not send any data to third parties.

## AI

The Rovo agent "Entitled Assistant" reads the same data through two read-only actions to answer questions in Rovo chat. Rovo is provided by Atlassian under Atlassian's terms: Rovo chat messages and the agent's answers are processed by Atlassian's AI, which may use third-party model providers as described in the Atlassian Trust Center. Entitled itself makes no requests outside Atlassian. The agent cannot change any data.

## Deleting data

"Clear data" on the Entitled page deletes everything the app has stored on the site. When the app is uninstalled, Atlassian removes its Forge storage according to Forge's data retention rules.

## Contact

Questions: see the customer support contact on the app's installation page.
