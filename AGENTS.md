# Working on Entitled

Guidance for people and coding agents who change this repository.

## What this app is

Entitled is a Forge app for Jira. It compares what customers paid for (payments), what they should have (catalog) and what they actually have (access records in the customer's service), finds mismatches in both directions and helps support fix them with a confirmation. See README.md for the product view.

## Layout

| Path | What it is |
|---|---|
| `src/engine/` | The reconciliation engine. Pure TypeScript: no Forge, no I/O, no clock reads, no AI. Same input, same output. |
| `src/backend/service.ts` | Business rules around the engine: loading data, fixes, the activity log, demo data. |
| `src/backend/access.ts` | Who may do what (view, fix, manage data, settings). |
| `src/backend/adapter.ts` | Boundary to the customer's service (grant, revoke, change plan, extend). Ships a demo LMS. |
| `src/backend/store.ts` | Storage interface, chunked lists for Forge KVS, storage keys. |
| `src/backend/customer-email.ts` | Finds the customer email in a ticket. |
| `src/index.ts` | Forge resolver and Rovo actions. Thin: it reads the Forge context and calls the service. |
| `src/frontend/main-ui-kit/` | UI Kit screens: global page, issue panel, shared pieces. |
| `src/demo/data.ts` | Fictional demo data. Every scenario fires exactly once. |
| `test/` | Vitest tests for the engine, service, storage, access rules and email lookup. |

Backend code is TypeScript. UI code is JSX for UI Kit.

## Rules

- **The engine stays pure.** Anything that needs Forge, storage or the network goes into `src/backend` or `src/index.ts`.
- **Tests first.** For new logic or a bug fix, write a failing test, then the code. Run `npm test` and `npm run typecheck` before every commit.
- **Fixes are human decisions.** A change to a customer's access needs `confirmed: true` from the UI. The service checks the user's rights, takes the write lock, runs the engine again on fresh data, and writes the activity log. The Rovo agent only reads and explains.
- **Rights are checked on the server.** The UI hides or disables buttons, but `EntitledService.authorize` decides. Fixes are for Jira administrators unless an administrator allows non-admin users (all of them; there are no roles yet). Loading or resetting data is for administrators only.
- **Storage limits.** Forge KVS holds at most 240 KiB per value. Store long lists with `getList`/`setList`, never as one array.
- **Fictional data only.** No real companies, people, emails or card numbers in code, tests, docs or demo data.
- **No secrets in the repository.** API keys go into Forge variables: `forge variables set --encrypt NAME value`.

## UI Kit

- Use only components from `@forge/react`. Plain HTML elements (`<div>`, `<strong>`) and other React component libraries do not render. There is no `Table` component: use `DynamicTable`.
- Do not put components with their own state or hooks (for example `User`, or anything with `useState`) inside `DynamicTable` cells: after a change the page can crash with React error #300. Keep one dialog per page and only plain buttons and text in cells (see `fixControl` in `shared.jsx`).
- Texts are in English and avoid technical jargon: the readers are support agents and finance people.

## Forge CLI

- Run Forge commands from the repository root.
- Use `--non-interactive` with `deploy`, `environments` and `install`.
- Run `forge lint` after every change to `manifest.yml`.
- After adding scopes or egress, deploy and then upgrade installations: `forge install --upgrade --non-interactive --site <site> --product jira --environment <env>`.
- Logs: `forge logs -e development --since 15m`.

```bash
npm install
npm test
npm run typecheck
forge lint
forge deploy --non-interactive -e development
```

The Rovo agent appears only on sites with Rovo enabled.
