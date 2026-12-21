# SmartShare Live Translation

Live subtitles and translated audio inside existing SmartShare meetings. It is not a separate app: it uses the
meeting page, its message channel, sign-in, Study Circle and lesson access, and parental controls.
Branch `security-ux-upgrade`. Not in production.

## How it works

```
Speaker's browser                     Our server (Render)                      Each listener's browser
-----------------                     -------------------                      -----------------------
microphone on + "Translate my speech"
speech -> text (Web Speech API;  --->  POST /api/translate/caption
 on the device when the browser         1. signed-in user (Bearer token)
 can, else its online service)          2. translation_begin (database): in this
                                           meeting now? waiting room admitted?
                                           child's parental setting? daily limit?
                                        3. Claude translates into the languages
                                           listeners chose (one call, all languages)
                <---------------------  4. translations (cached 10 min in memory)
sends {original, translations} over the meeting's data channel ----------------->  subtitles in my language
                                                                                   + optional synthetic voice
```

* The Anthropic key exists only on the server. Browsers never see it.
* No audio reaches our server. Text is not stored, except the optional saved transcript below.
* Translated audio uses the listener's own device voices (speechSynthesis). It never imitates a participant.
* Every name, caption and AI answer is inserted with `textContent`, never as HTML.

## What is real and what is simulated

| Part | Status |
|---|---|
| Language choice, modes, subtitle size, show original, volume, mute original | Working (tested in the browser) |
| Speech to text | Working through the browser's Web Speech API. Chrome and Edge support it; Safari partly; **Firefox doesn't** |
| On-device speech for privacy | Used whenever the browser reports it (`processLocally`). Otherwise the browser's online service is used after asking |
| Translation | Real Claude call on the server. **Needs `ANTHROPIC_API_KEY` on Render.** Without it, people see the original words and a note |
| Translated audio | Working with the device's installed voices; if a language has no voice, subtitles are shown instead |
| AI Tutor help on a line, material translation, pronunciation practice, My words | Working (AI parts need the key) |
| Saved transcripts | Working, off by default (see Privacy) |
| `meeting.html?...&demo=translation` sample lesson | **Simulated**: pre-written French/Spanish/German lines, labelled "Simulated demo" on screen |
| Reading text inside a shared screen (OCR) | **Not built.** Share the file (PDF/text) instead; scanned pages and pictures are reported as unreadable |

## Languages

English, French, Spanish, Arabic (right-to-left handled), Portuguese, Chinese (Simplified), German, Italian, Russian,
Hindi. The panel's "What works for each language on this device" table checks the three parts separately:
speech-to-text (on this device / online / not available), translation (server list), voice (installed voices).
To add a language: add it to `LANGS` in `lib/translate.js` and `js/translate.js`, then tick it in Super Admin settings.

## Privacy, children and consent

* Everyone in the meeting sees a notice naming whose speech is being turned into text, and a chat line when someone
  starts. Speech is only processed while that person's microphone is on.
* Adults are asked once before their voice goes to the browser maker's speech service.
* Children (under 18): a parent chooses **Off**, **Only on this device (default)**, or **Allow the browser's
  service** (Parent → Children → settings). The server refuses a child's caption translations when the parent chose
  Off. "Only on this device" is enforced in the child's browser (the server can't see where speech was processed).
  Children can always read translations of others.
* AI Tutor help follows the AI Tutor's own rules (platform switch, parent's switch, daily limit).
* Saved transcripts: impossible while Super Admin retention is 0 (default). When retention is set, the host may ask;
  only lines of people who agree are saved, each expires after the retention period (purged hourly), withdrawing
  deletes the person's lines, and readers are limited to the host, the speaker, people who agreed, and parents of a
  child in the lesson. **Administrators have no access.**
* Limits: per person 90 captions/minute and 8 document/AI requests/minute; per network 400/minute; per person per day
  150,000 characters (Super Admin can change). Refusals don't count toward the limit.

## Setup

1. Render → `smartshare-secure` (preview) → Environment → add `ANTHROPIC_API_KEY` (optional `AI_MODEL`, default
   `claude-haiku-5-5`). Save and let it redeploy. The log line `ai: key accepted` confirms it.
2. Optional: run `node scripts/translation-eval.js` in the Render shell to measure term accuracy and speed.
3. Super Admin → Platform settings → Live Translation: languages, daily limit, transcript retention.
4. Parents of children: Children → each child's settings → "Translating your child's speech".

Database: migrations `0015_live_translation.sql` (applied as `live_translation` and `live_translation_by_code`).
API: `POST /api/translate/caption`, `/api/translate/document`, `/api/translate/tutor`, `GET /api/translate/status`.

## Test results (December 21, 2026)

* Server (fake Supabase and fake Anthropic): 14/14 — sign-in, meeting access, parental refusal, daily limit, only
  requested languages, the speaker's own language skipped, speech sent as data with instructions not to obey it,
  invalid model output dropped, caching, foreign-origin blocking, document and AI Tutor rules, key never exposed,
  per-person rate limit.
* Database (rolled back): 35/35 — strangers refused, waiting room respected, host and participants allowed, parent
  watching allowed, child default on-device, parent Off refuses captions (audited), daily limit, platform switch,
  preferences private, every transcript rule above, purge, audit chain intact.
* Browser, English tutor + French student (phone size) + Spanish parent: 38/38 — French and Spanish subtitles with
  the speaker's name, Spanish synthetic voice, language change mid-meeting, two people speaking at once, failure
  shown as "Translation unavailable" with the original, HTML in speech shown as text, mute original, microphone off
  stops speech-to-text, AI Tutor, material translation, pronunciation scoring, child on-device and Off rules, adult
  asked before the online service, guests must sign in, simulated demo labelled, no WCAG A/AA violations in the
  panel, no sideways scrolling on a phone, no speech-engine calls just from joining.
* Settings screens: 6/6. Existing suites unchanged: 69/69 security UI, roles, accessibility 0 violations, 44/44
  server tests.
* **Not measured yet**: real translation accuracy and real end-to-end delay (need the Anthropic key; use the eval
  script), real speech recognition quality (needs real voices), Safari and Android devices, LiveKit mode (the media
  server isn't configured; meetings currently use direct connections and the relay).

## Known limits

* A participant could send made-up "translations" over the data channel, like they can send any chat message.
  Captions are labelled with the sender, as chat is.
* The browser decides the spoken language; "I speak" must be set by the speaker. The server reports the detected
  language and the speaker is told if it seems different.
* Delay is roughly the end of a sentence plus one model call; long sentences are shown as live original text while
  being translated. Translated audio skips older lines to keep up and says so.

## Before production (Super Admin approval required)

Follow `docs/security/approval-checklist.md`, plus: set the key on the live service, run the eval script, try a real
lesson with three devices (one Safari/iPhone, one Android, one desktop), and decide the transcript retention.
