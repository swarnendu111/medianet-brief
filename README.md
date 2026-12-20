# Daybreak for Media.net

Prototype for the Media.net APM case study, topic 2: turning 1,000+ daily news articles into a short, trustworthy brief for executives.

Live site: add the Vercel URL here after deploying.

## What's inside

| Interface | Route | Who it is for |
|---|---|---|
| Home | `/#/` | Demo script, QR code to open on a phone |
| Executive | `/#/exec` | Swipeable mobile brief: green approved, yellow awaiting approval, grey earlier, red corrections |
| Story so far | `/#/story/<thread>` | Timeline, background, what's next, grounded Q&A |
| Comms desk | `/#/desk` | Approve, edit, kill, live lane, flags and corrections, source report |
| Enterprise data | `/#/data` | Company, watchlist, people and roles, CSV upload, sources, rules |
| Developer | `/#/dev` | Pipeline, scoring, story states, API runner, key status |

## How it runs

- Static front end (`index.html`, `assets/`) with no build step.
- Serverless functions in `api/` (Node 20, no dependencies).
- `data/snapshot.json` holds a brief built from real public articles up to 18 Dec 2026.
- Demo state (swipes, flags, approvals, edits) is saved in the browser's local storage.
- Every AI feature has a fallback, so the site works with no keys at all.

## Environment variables (Vercel, Settings, Environment Variables)

| Name | Needed for | Free source |
|---|---|---|
| `GEMINI_API_KEY` | Ask box, card drafts, new or update check | Google AI Studio |
| `NEWSDATA_API_KEY` | Morning batch | newsdata.io |
| `GNEWS_API_KEY` | Morning batch, needs a second source | gnews.io |
| `SERPAPI_API_KEY` | Optional Google News lookups in the ask box | serpapi.com |
| `GEMINI_MODEL` | Optional, defaults to `gemini-4-hydrogen`, then Flash Lite and Flash as fallbacks | |
| `AI_PROVIDER` | Optional: `gemini` (default), `anthropic` or `openai` | |

Keys stay on the server. `/api/health` only reports whether each one is set.

## Run locally

```
npm run dev
```

Then open http://localhost:3000. `npm run gen` rebuilds `lib/config.js` from the snapshot and source list.
