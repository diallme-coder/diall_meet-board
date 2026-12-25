# Family plans (monthly and annual billing)

Parents choose a family plan in **Payments → Family plan**. Payments are taken by **Stripe Billing**. Card details are typed only on Stripe's own pages (Checkout and the customer portal) and never reach SmartShare.

## Plans

| Plan | Monthly | Annual | Study Circles | Children covered | What it unlocks |
|---|---|---|---|---|---|
| Free | $0 | $0 | 0 | 0 | Parent account, linking children, consent, approving tutor invitations |
| Family Basic | $9.99 | $99.99 | 2 | 2 | Creating circles, inviting approved tutors, Watch Live, progress tracking |
| Family Premium | $19.99 | $199.99 | Unlimited (fair use: 25) | All (fair use: 10) | Everything in Basic, plus the AI Tutor for children under 18, advanced reports, multilingual tools and automatic notifications |

- The annual price saves about 17% compared with 12 monthly payments. The page works out the percentage from the live prices.
- **Linking is always free.** Every parent can link children, give consent and approve or decline invitations. A plan sets how many children get the paid features. The plan covers the children linked first.
- **Existing manual "family" subscribers** (the earlier $19/month plan) are treated as Family Premium. They stay managed by the team (`provider = manual`) until they choose a card plan.
- A Super Admin changes prices, limits, features and promotions in **Billing & pricing**. Every change is audited.

### What is enforced, and where

The database checks entitlements in `private.family_entitlement`. A parent's own browser can't change them.

| Feature | Check |
|---|---|
| Create a Study Circle (parent) | `create_circle`: the plan must include circles, the parent must be under the plan's circle limit, and the child must be covered |
| Watch Live | `watch_session`: the plan must include live monitoring for a covered child. Otherwise the result is `reason: "plan"` |
| AI Tutor (students under 18) | `ai_tutor_begin`: a linked parent's plan must include the AI Tutor and cover the child. Otherwise the result is `reason: "plan"` |
| Advanced reports, multilingual tools, automatic notifications | Listed on Premium, but **not locked yet**: they stay available to everyone, as before |
| Safety notifications, consent, accepting invitations | Never locked |

Tutors creating their own circles are not affected.

## Plan changes (standard rules)

| Change | When | Money |
|---|---|---|
| Upgrade (Basic → Premium) | Right away | Prorated. Unused time is credited and the difference is charged now. The exact amount is shown before the parent confirms. |
| Monthly → annual | Right away | Prorated, as above |
| Downgrade (Premium → Basic) | At the next renewal | Nothing until then. The parent keeps the current plan. |
| Annual → monthly | At the next renewal | Nothing until then |
| Turn off auto-renewal | At the end of the paid period | No refund for the rest of the period. The parent can turn it back on before the end. |

How the rules work:

- **Rule for mixed changes:** a change happens right away only when neither the plan nor the billing frequency goes down. Anything else waits for the renewal.
- **Immediate changes:** the change is applied with `proration_behavior=always_invoice` and `payment_behavior=pending_if_incomplete`. If the bank asks the parent to confirm the payment, the plan doesn't change until it's paid. The `proration_date` from the preview is reused, so the parent pays exactly the amount they were shown.
- **Changes at renewal:** these use a Stripe subscription schedule. The current price runs until the period ends, then the new price applies, then the schedule is released. The page shows the scheduled change, with "Keep my current plan" to undo it.

## Failed payments and expiry

- When a payment fails (Stripe status `past_due`), the parent keeps the plan for a **grace period** (default 7 days; a Super Admin can set 0–60 days). The parent is notified with the date.
- Support staff can extend the grace period by 1–14 days at a time, up to 30 extra days in total. They must give a reason, and the extension is audited.
- When grace ends, or a cancelled plan reaches its end date, the parent falls back to **Free**. **Nothing is deleted:** Study Circles, memberships, children's academic records, invoices and history all stay. Only new paid actions are refused (new circles, Watch Live, the AI Tutor for children).

## Who can do what

| Person | Can | Can't |
|---|---|---|
| Parent | Subscribe, change plan or frequency, turn auto-renewal off or on, see invoices, open the Stripe portal (payment methods, receipts) | Set their own plan, status or entitlements, or see other families' data |
| Admin (scope "support") | Look up a family's plan, status, renewal and invoice totals, and extend grace (with a reason). Every lookup is audited. | See card details or invoice links, change prices or plans, refund |
| Super Admin (with 2FA) | Edit prices, limits, features, the grace period and fair-use limits, manage promotions, create Stripe prices and codes, see analytics, give plans by hand | Change a card-paid subscription by hand (it is managed in Stripe) |
| Server (Stripe webhook) | Write subscription state and invoices, using the server secret, from Stripe's own data | Nothing else |

## Server endpoints (`lib/billing.js`)

| Endpoint | What it does |
|---|---|
| `GET /api/billing/config` | `{ enabled }` |
| `POST /api/billing/checkout` | `{ plan, interval, promo? }` → Stripe Checkout URL (subscription mode) |
| `POST /api/billing/change` | `{ plan, interval }` returns a preview. With `{ confirm: true, proration_date }` it applies the change. |
| `POST /api/billing/change/cancel` | Drops a scheduled change |
| `POST /api/billing/cancel` | `{ resume? }`: turns auto-renewal off, or back on |
| `POST /api/billing/portal` | Stripe customer portal URL |
| `POST /api/billing/admin/sync` | Super Admin with 2FA: creates missing Stripe products, prices and promotion codes |
| `POST /api/billing/webhook` | Stripe events |

How the webhook is protected:

- The `Stripe-Signature` is verified (HMAC-SHA256, constant-time compare, 5-minute replay window).
- Each event is processed once (`private.billing_events`).
- Subscription state is always read back from Stripe before it's stored, so events that arrive out of order can't roll it back.

Stripe prices can't be edited. When a Super Admin changes a price, the old Stripe price ids are cleared, and "Create Stripe prices" makes new ones. Families already subscribed keep their price, because every price ever used is kept in `private.billing_prices`.

## Setting it up

1. **Stripe dashboard (test mode first):** create a webhook endpoint at `https://<server>/api/billing/webhook` with these events:
   - `checkout.session.completed`
   - `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`
   - `invoice.created`, `invoice.finalized`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`
2. **Turn on the customer portal** (payment methods, invoice history, and cancellation off: cancellation is handled in SmartShare so the rules above apply).
3. **Render → Environment** (the person who owns the account enters these; they are never pasted in chat):
   - `STRIPE_SECRET_KEY` (a restricted key is fine)
   - `STRIPE_WEBHOOK_SECRET`
   - `SSC_SERVER_SECRET`, with its SHA-256 registered in `private.service_secrets` as `server`
   - `PUBLIC_SITE_URL` (optional)
4. **In Billing & pricing**, press **Create Stripe prices and promotion codes**.
5. **At go-live**, with Super Admin approval, apply `supabase/migrations/0022_family_billing_enforcement.sql`. This switches on the limits above (circles, children, Watch Live, AI Tutor). Before 0022, plans can be sold, but nothing is locked.

## Tests

| Suite | What it covers |
|---|---|
| `tests/db/family_billing_test.sql` | 81 checks: RLS, roles, 2FA, server secret, sync, grace, expiry, preserved records, legacy plans, promotions, analytics, enforcement. It loads 0022 in the same transaction. |
| `tests/server/billing.test.js` | Change rules, signature and replay checks, Checkout parameters, prorated changes, scheduled changes, cancel and resume, portal, admin sync, webhook idempotency. Uses a fake Stripe. |
| `tests/ui/test_billing.py` | 52 browser checks: the parent page, the change dialog, invoices, the Super Admin page, the support lookup, phone layout, axe and CSP |
