# Entitled — video script (under 5 minutes)

Before recording:
- Jira language: English (Profile → Personal settings → Language).
- Global page → **Reset demo data**, then **Load demo data**.
- Prepare two tickets in a support space (description text below), created after loading the demo:
  - "I paid for Premium but have no access" — mentions alex.rivera@example.com.
  - "I paid but Premium is not active on my account" — mentions jordan.lee@example.com.
- Browser zoom 110–125% so text is readable; close other tabs and notifications.

| Time | Screen | Voice-over |
|---|---|---|
| 0:00–0:25 | Title slide or the Jira queue | "A customer pays for Premium and still doesn't have it. Or the opposite: a refund went through, and they still have access. Support checks three systems by hand, and finance never sees the second case. Entitled is a Forge app that compares what customers paid, what they should have, and what they actually have, right in Jira." |
| 0:25–1:15 | Apps → Entitled. Click **Load demo data** | "Here is a demo: fictional payments, a price catalog and a course platform. One click loads them, and the real engine runs. Nine mismatches. Five customers paid and didn't receive. Four received and didn't pay, which is $128 a month not collected." Click the **Received, not paid** tab. "Each row has the reason, the evidence and a recommended fix." |
| 1:15–1:55 | Click **Upgrade to Premium** (maria.chen) → dialog → **Confirm** | "Maria paid for Premium but has Basic. I check the confirmation: the customer, the payment it's based on. Confirm. The engine runs again on fresh data before changing anything, and the fix can't be applied twice." Open **Activity log**: "Every change is logged: who, when, what, and based on which payment." |
| 1:55–2:45 | Open the Alex ticket, scroll to the **Entitled** panel | "Now the support view. Alex writes: paid, but no access. The panel found the email in the ticket and shows what Alex paid for, should have, and actually has. Paid, no access. One click, confirm" → **Grant Premium platform access** → **Confirm** → "Access matches payments." |
| 2:45–3:35 | Open the Jordan ticket | "Trickier: Jordan paid from a personal email that has no account. Entitled never grants access automatically here. The agent checks the receipt, then confirms that the payment is Jordan's." Click **Payment is from jordan.lee@example.com**, show the warning, **Confirm**. "The link is logged. Now it's a normal case: grant, confirm." |
| 3:35–4:25 | Rovo chat → **Entitled Assistant** on the Alex or Jordan ticket. Ask: "What is the access status for this ticket?" then "Which customers have access they didn't pay for?" | "The Rovo agent explains: it uses the same engine, cites the payment and the dates, and lists over-access for finance. It doesn't change anything itself: fixes stay a human decision in the panel." |
| 4:25–4:50 | Global page, mismatches list | "Under the hood: a deterministic TypeScript engine with tests for every scenario, confirmed and idempotent fixes, an activity log, and an adapter for the customer's own service. Next: a Stripe connector and real LMS adapters." |
| 4:50–5:00 | Title | "Entitled: what customers pay for is what they get." |

Ticket descriptions:

- Alex: "Hello, I paid for the Premium plan but my account alex.rivera@example.com still has no access. Alex Rivera"
- Jordan: "Hello, I bought the Premium plan yesterday, but my account jordan.lee@example.com still shows the free version. Jordan Lee"

Check before upload: length under 5:00, YouTube visibility **Public**, no real customer data on screen, no API tokens or keys on screen.
