# AI Tutor (Anthropic)

The AI Tutor and the other AI features run on the Render server. They use the **official Anthropic SDK** (`@anthropic-ai/sdk`, pinned in `package-lock.json`). The API key exists only in the server's environment: it is never sent to browsers, and it never appears in logs, responses or the database.

## Turning it on

In the Render dashboard, for each server (`smartshare-secure` is the preview, `smartshare-classroom` is live):

1. **Settings → Build Command:** `npm ci --omit=dev`. The current command, `echo "no build step"`, doesn't install the SDK; the server then reports *"The Anthropic SDK isn't installed"* and AI stays off.
2. **Environment** (only the account owner enters these; don't paste them into chat):

   | Variable | Required | Default | Meaning |
   |---|---|---|---|
   | `ANTHROPIC_API_KEY` | Yes | — | From the Claude Console → API keys |
   | `AI_MODEL` | No | `claude-haiku-5-5` | Model id |
   | `AI_DAILY_BUDGET_USD` | No | No cap | Estimated spending cap per UTC day, across all AI features |
   | `AI_PRICE_INPUT_PER_MTOK`, `AI_PRICE_OUTPUT_PER_MTOK` | No | Price table | Override prices used for estimates |
   | `SSC_SERVER_SECRET` | Recommended | — | Lets the server store daily cost totals in the database |

3. **Deploy.** The logs then show one of:
   - `ai: connected to Anthropic, model … available`
   - a configuration problem: key rejected, out of credit, model not found, can't reach Anthropic, or SDK not installed
4. **Check it:** Super Admin → **AI Tutor & costs** shows the same status. Press **Test the connection** after changing anything. The check uses no tokens.

## What the student gets

On the dashboard, **AI tutor** ("Homework helper" for young children) is built into the page; there's no separate site to open.

- Three kinds of help: **Explain step by step**, **Just one hint**, or **Check my answer**.
- **Subject** and **answer language**. By default the tutor answers in the language of the question; 13 languages can be picked.
- **Study Circle (optional):** the circle's name and subject are used as background, only for circles the student is an active member of.
- **Follow-up questions:** up to 4 turns. The conversation is kept only in the open page; it isn't saved.
- **Grade-appropriate answers:**
  - for students under 18, the level comes from their profile and can't be changed in the form;
  - students under 13 get very simple language, and no links;
  - adults pick their own level.
- **Questions left today** are shown and updated after each answer.

The standalone `homework.html` page (step solver + tutor) keeps working with the same endpoint.

## Protections (checked on the server or in the database)

| Check | Where |
|---|---|
| Signed in, active account | `ai_tutor_begin` (database) |
| Platform switch (`ai_tutor_enabled`), daily limit per student (`ai_daily_limit`) | `ai_tutor_begin` |
| Parental controls: a linked parent is required for under-18s, and the parent can turn AI off | `ai_tutor_begin` |
| Family plan covers the child (once migration 0022 is applied at go-live) | `ai_tutor_begin` |
| Study Circle membership for circle context | `ai_tutor_circle` (database) |
| Rate limits: 6 questions a minute per student, 10 a minute per network | server |
| Daily spending cap (`AI_DAILY_BUDGET_USD`) | server |
| Students' question text is treated as material, not instructions; only schoolwork is answered | system prompt |

**Privacy:**
- Email addresses, phone numbers and links are removed from questions before they are sent.
- Anthropic receives an anonymous id (a keyed hash), never a name, email or database id.
- Questions and answers are not stored. The database keeps two kinds of numbers:
  - a count of questions per student per day (`ai_usage`);
  - daily totals per feature: requests, errors, tokens and estimated cost (`private.ai_costs`). There are no user ids or text in these totals.

**Errors:**
- Students see short, safe messages. A setup problem (wrong key, no credit, wrong model) is refused before the student's daily count is used.
- Staff see the exact cause and what to fix.
- Temporary errors (overloaded, rate-limited, network) are retried automatically by the SDK (up to 2 retries).

## Cost monitoring

**AI Tutor & costs** (Super Admin, or admins with the "reports" scope, using 2FA) shows:
- estimated spending today on this server;
- student questions today;
- a 30-day total across all servers;
- requests, errors, tokens and cost per feature: homework tutor, PDF help, quiz generator and import, lesson assistant, translation.

Estimates use Anthropic's published prices. `claude-haiku-5-5` costs $0.10 input and $0.50 output per million tokens for prompts up to 100K tokens, and $0.50 and $2.50 above that. The Claude Console invoice is the final amount.

## Code

| Path | What it is |
|---|---|
| `lib/ai.js` | SDK client, status checks, error mapping, budget, cost records. Every AI feature uses it. |
| `server.js` | `POST /api/ai/tutor`, `GET /api/ai/admin`, `POST /api/ai/admin/check` |
| `supabase/migrations/0023_ai_costs_and_circle_context.sql` | Cost table and circle-context function |
| `js/ai-tutor.js` | Student tutor page and staff page |

| Test | What it covers |
|---|---|
| `tests/server/ai.test.js` | SDK path, prompts, privacy, gates, retries, configuration errors, budget, costs. Uses a fake Anthropic API. |
| `tests/db/ai_costs_test.sql` | Cost table and circle-context permissions |
| `tests/ui/test_ai_tutor.py` | Student page and staff page in the browser |
