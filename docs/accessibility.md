# Accessibility: admin and Super Admin pages (WCAG 2.1 AA)

Scope: `app.html` and every admin / super_admin view (Overview, Users, Admins, Approvals, Support, Reports,
Operations, Subscriptions, Security Center and its sub-pages, Platform settings, Audit log, Account, Notifications).
Branch `security-ux-upgrade`. Line numbers refer to the code **before** this change (commit `ef7c02f`).

Last automated run (axe-core, WCAG 2.0/2.1 A + AA + best practice, dark and light themes, 1280px and 320px):
**0 violations, 0 script errors.** Automated tools find roughly a third of real problems, so the manual
checklist at the end is still required before release.

## Findings and fixes

| # | Issue | WCAG 2.1 | Severity | Where (before) | Fix |
|---|---|---|---|---|---|
| 1 | Destructive and high-impact actions (suspend, remove role, grant admin, turn off two-factor, sign out everywhere, unlock, delete) used `window.confirm()`: no `aria-describedby`, no named action button, focus not restored | 2.4.3, 3.3.4, 4.1.2 | High | `js/app.js` 135, 139, 1477–1616, 1823, 2193, 2196, 2356, 3104, 3159–3167, 3191, 3238, 3259; `js/app-security.js` 60, 68, 264; `js/app-publish.js` 151, 228 (34 calls) | New `ask()` dialog: native `<dialog role="alertdialog">`, `aria-labelledby` + `aria-describedby`, Tab kept inside, Escape = cancel, focus returns to the button; destructive actions start on **Go back** and the confirm button names the action ("Suspend", "Delete") |
| 2 | Form errors shown only as a short-lived toast; no `aria-invalid`, no message tied to the field, browser's native bubbles | 3.3.1, 3.3.3, 4.1.3, 1.3.1 | High | `js/app.js` 1659–1670 (`onSubmit`) | Validation before submit: `aria-invalid="true"`, inline `.field-error` linked by `aria-describedby`, error summary with `role="alert"` that takes focus and links to each field; server errors go in the same summary; errors clear as the field is fixed |
| 3 | Helper text (`.hint`) not tied to its field | 1.3.1, 3.3.2 | Medium | all `.field` blocks rendered by `js/app.js` | `enhanceForms()` links each hint with `aria-describedby` after every render and in dialogs |
| 4 | Dialogs did not return focus to the control that opened them; some had no name | 2.4.3, 4.1.2 | High | `js/app.js` 121 `openModal`, 127 `closeModal` | Opener remembered and refocused on `close`; dialog named from `#modal-title` or its first heading |
| 5 | Labels visually hidden, placeholder acting as the visible label | 3.3.2, 2.5.3 | Medium | `js/app.js` 1202 (user search), 1462 (new email); `js/app-security.js` 221 (pilot email) | Labels now visible |
| 6 | Search button's spoken name didn't start with its visible word "Search"; label `display:none` on phones | 2.5.3, 4.1.2 | Medium | `js/app-shell.js` 54; `css/app.css` 416 | Name comes from the visible text, `aria-keyshortcuts="Control+K"`; on phones the word is visually hidden but still read |
| 7 | Logo links had no accessible name at 320px | 2.4.4, 4.1.2 | Medium | `app.html` 22, 41 | `aria-label="SmartShare home"` |
| 8 | Wide tables scrolled but couldn't be reached by keyboard | 2.1.1, 1.3.1 | Medium | `css/theme.css` 188 (`.table-wrap`) | Each `.table-wrap` gets `tabindex="0"`, `role="region"` and a name from the table caption, plus a focus outline |
| 9 | Horizontal scroll at 320px (grid children, inputs, hidden table header text) | 1.4.10 | Medium | `css/theme.css` (grid and input rules) | `min-width:0` on grid children, `max-width:100%` inputs, wrapping rows, `position:relative` on table wrappers |
| 10 | No `prefers-reduced-motion` handling in the app shell | 2.3.3 (AAA, advisory) | Low | `css/theme.css` | Animations and transitions reduced to near zero when the user asks |
| 11 | No footer / accessibility statement or way to report barriers | 1.3.1 (landmarks), best practice | Low | `app.html` 60 (after `</main>`) | `<footer>` with statement; contact uses Platform settings → support email, plus Help & support |
| 12 | Page address (`#role/section/id`) flowed into the page markup; the id part was not checked (Semgrep DOM-XSS finding, also failing earlier CI runs) | Security (CWE-79) | High | `js/app.js` 309–318 (`route`), 2479 (plan price) | Role and section taken only from our own lists, id must match `[A-Za-z0-9_-]{1,64}`; plan price written with `textContent` |
| 13 | `assign_ticket` (support scope) changed data without an audit entry; audit rows did not record the outcome | Admin guardrail | High | `supabase/migrations/0008_support_payments_settings_ai.sql` 259 | Migration `0014_audit_outcome.sql` (applied): every audit row now records `outcome`, and ticket assignment is logged |

Checked and already correct: one `<h1>` per view with no skipped levels; header / nav / main landmarks; skip link
(visible on focus); every data table has `<caption>`, `<thead>` and `scope`; icons have `aria-hidden="true"`;
icon-only buttons have `aria-label`; status badges carry words, not just color; `:focus-visible` outline 2px in the
accent color (meets 3:1 in both themes); no linked PDFs or image-only notices in the admin area.

## Server-side protection (checked, not just hidden buttons)

* Every admin database function checks the caller's role or scope (`assert_staff`, `private.require_scope`) and
  privileged ones require a fresh passkey step-up (`private.require_stepup`). None can be run by signed-out users.
* Staff functions require two-factor sign-in (`aal2`).
* The audit log is append-only and hash-chained (each row stores the previous row's hash). Users cannot write to it
  directly; `private.audit_verify()` returns null when the chain is intact (last check: intact).
* Each entry records actor, action, target, time and outcome.
* **Limit:** a refused action is rolled back, so it does not appear in the audit log. Refusals show up in the
  Supabase API logs and as server security events in the Security Center.

## Accessibility statement (in the app footer)

> **Accessibility:** SmartShare Classroom aims to meet the Web Content Accessibility Guidelines (WCAG) 2.1 Level AA.
> If something is hard to use with your device, keyboard or assistive technology, tell us and we'll help you get
> what you need another way: email *[support email from Platform settings]* or use Help & support. Please say which
> page and what happened. Last reviewed December 2026.

## Manual checks before release

**Keyboard only (unplug the mouse)**
1. Load any admin page, press Tab once: "Skip to main content" appears; Enter moves focus to the page heading.
2. Tab through the whole page and back with Shift+Tab: every control is reached in a sensible order and the
   outline is always visible.
3. Account menu: Enter opens it, arrows move, Home/End jump, Escape closes and returns to the account button.
4. Ctrl K opens the page search; Escape closes it and returns focus.
5. Users → Suspend: dialog opens with focus on **Go back**; Tab stays in the dialog; Escape cancels and focus is
   back on Suspend; open again, Tab to **Suspend**, Enter runs it.
6. Admins → Add an admin with an empty email: the summary appears and is focused, the link in it moves to the
   field, the field is outlined, typing a valid email removes the error.
7. A wide table (Audit log): Tab reaches the table area and arrow keys scroll it.

**400% zoom / 320px**
1. Browser at 1280px wide, zoom 400% (or a 320px window). Visit every admin page.
2. No sideways scrolling except inside data tables; nothing cut off or overlapping; the menu opens as a drawer.
3. Dialogs fit and can be scrolled; buttons stay reachable.
4. Also check 200% text-only zoom (Firefox "Zoom text only").

**Screen reader** (NVDA + Firefox or Chrome on Windows; VoiceOver + Safari on Mac)
1. Headings list (NVDA H / VoiceOver rotor): one level-1 heading per page, then level 2, no gaps.
2. Landmarks list: banner, navigation "Dashboard menu", main, footer.
3. Every field reads its label, hint and, after a failed submit, its error; "invalid entry" is announced.
4. The error summary is read as soon as it appears.
5. Confirmation dialogs read the title and the message; the confirm button reads the action ("Remove", "Suspend").
6. Tables read their caption and column headers as you move through cells.
7. Notifications bell and toasts are announced without moving focus.
8. Turn on "reduce motion" in the OS: no sliding or fading in the dashboard.

**Contrast**: spot-check any new colors with a contrast checker (4.5:1 text, 3:1 large text, icons, borders, focus).
