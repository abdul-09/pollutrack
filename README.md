# Pumzi — Build with Gemma: GDG Pwani Hackathon

Neighbourhood-level pollution hotspot detection for Mombasa. A citizen
photo gets read by Gemma 4, merged with sensor data and a deterministic
24h trend prediction, and turned back into a bilingual, actionable
dispatch alert by Gemma 4 again. See `PROMPT.md` for the full spec and
`plan.md` for the build order.

## What's in this repo

```
supabase/
  migrations/         Schema: readings, hotspots, PostGIS clustering fn
  seed.sql            Synthetic demo data (real Mombasa coordinates)
  functions/
    citizen-report/   Public intake: photo + location + note -> Gemma
                       vision classification -> readings row
    ingest-openaq/     Live PM2.5 pull for Mombasa from OpenAQ
    compute-hotspots/  Clustering + deterministic 24h prediction +
                       Gemma alert generation -> hotspots row
    _shared/gemma.ts   Dual-path Gemma 4 client: Google AI Studio
                       (primary) or Ollama (local fallback), same
                       function-calling schemas either way
web/
  src/                 React + Vite + TS + Tailwind + MapLibre. One
                       public dashboard: map, hotspot list, report form.
notebook/
  pumzi_demo.ipynb     Standalone, clonable notebook running both Gemma
                       calls against sample data. No dependency on the
                       deployed app -- this is the submission's "clonable
                       notebook" fallback and your insurance if the live
                       demo breaks mid-pitch.
```

## You said you'd add keys later — here's exactly what's needed and where

Nothing in this scaffold will run until you fill in `.env` (root) and
`web/.env.local`. Copy `.env.example` to `.env` now so you can see the
full list:

| Variable | Where to get it | Used by |
|---|---|---|
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Supabase project settings -> API | Edge Functions, frontend |
| `GEMMA_PROVIDER` | `google` or `ollama` — set this, don't leave it blank | `_shared/gemma.ts` |
| `GOOGLE_AI_STUDIO_API_KEY` | https://aistudio.google.com -> Get API key | Edge Functions, if `GEMMA_PROVIDER=google` |
| `OLLAMA_HOST` | Default `http://localhost:11434`, only relevant when running functions locally | Edge Functions, if `GEMMA_PROVIDER=ollama` |
| `OPENAQ_API_KEY` | https://explore.openaq.org -> API keys | `ingest-openaq` |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | Same Supabase values, `VITE_` prefix so Vite exposes them to the browser | Frontend |

## Setup, in order

### 1. Supabase project

```bash
npm install -g supabase
supabase login
supabase init            # if this isn't already a supabase project
supabase link --project-ref <your-project-ref>
supabase db push          # runs migrations/0001_init.sql and 0002_storage.sql
```

Enable `postgis` in the Supabase dashboard (Database -> Extensions) if
`db push` doesn't enable it automatically on your plan.

### 2. Environment

```bash
cp .env.example .env               # fill in the table above
cp web/.env.example web/.env.local # VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
supabase secrets set --env-file .env
```

### 3. Demo data (recommended — don't wait on live APIs to see something)

`supabase/seed.sql` has synthetic readings at three real Mombasa locations
(Changamwe industrial corridor, Likoni ferry queue, Nyali). Local dev:
`supabase db reset` runs it automatically. Remote/linked project: paste it
into the Supabase Dashboard SQL Editor once.

### 4. Deploy Edge Functions

```bash
supabase functions deploy citizen-report
supabase functions deploy ingest-openaq
supabase functions deploy compute-hotspots
```

Trigger the pipeline manually for a demo (no cron needed):

```bash
curl -X POST "https://<project-ref>.supabase.co/functions/v1/compute-hotspots" \
  -H "Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>"
```

### 5. Frontend

```bash
cd web
npm install
npm run dev
```

### 6. Notebook fallback

```bash
cd notebook
pip install -r requirements.txt --break-system-packages
jupyter notebook pumzi_demo.ipynb
```

Set `GOOGLE_AI_STUDIO_API_KEY` (and optionally sample image paths) at the
top of the notebook. It runs the classification and alert-generation calls
directly against Gemma 4, with no Supabase dependency at all.

## Known hackathon-scope simplifications (say these out loud to judges, don't hide them)

- **No auth on hotspot status changes.** The public dashboard can move a
  hotspot through `open -> flagged -> actioned -> resolved` with no login.
  That's intentional for a one-day demo, not an oversight — a real
  deployment needs a role-gated municipal view, cut here to spend the time
  on the two Gemma calls instead.
- **Ward population / health-burden estimate is not included in this
  scaffold.** `PROMPT.md` describes it as optional; it's cut from this
  build so the deterministic 24h prediction and the two Gemma calls got
  the time instead.
- **The 24h prediction is a documented multiplier on a trailing average,
  not a trained forecaster.** Be ready to explain the formula — it's in
  `compute-hotspots/index.ts`, and it's simple on purpose.
- **`GEMMA_PROVIDER=ollama` only works when running Edge Functions
  locally** (`supabase functions serve`) — a deployed cloud function can't
  reach `localhost:11434`. Use `google` for the deployed live demo; keep
  `ollama` ready as a same-laptop fallback if venue wifi drops during the
  pitch.

## Data sources / citations

- Njeru, M.N. et al. (2024). *First Results From a Calibrated Network of
  Low-Cost PM2.5 Monitors in Mombasa, Kenya Show Exceedance of Healthy
  Guidelines.* GeoHealth. DOI: 10.1029/2024GH001049
- OpenAQ API — https://docs.openaq.org
- Gemma 4 — https://ai.google.dev, Google AI Studio + Ollama
