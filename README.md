# TechParadice Lead Engine (MVP)

A Cloudflare Workers-based lead discovery and qualification starter for TechParadice. It discovers businesses through OpenStreetMap (Nominatim + Overpass), checks website performance/SEO with PageSpeed Insights, scores opportunities, stores leads in Supabase, and drafts outreach messages. It does **not** send outreach automatically.

## What is included

- Minimal TechParadice-branded dashboard (static assets served by the Worker)
- Cloudflare Worker API with token-protected admin routes
- Cloudflare Queue for discovery and website-analysis jobs
- Daily Cron Trigger for active campaigns
- Supabase SQL migration for campaigns and leads
- OpenStreetMap discovery via Nominatim + Overpass (with OSM attribution)
- PageSpeed Insights integration
- Deterministic lead scoring and outreach draft generation
- Unit tests for validation, scoring, website normalization, and draft generation

## Architecture

- Cloudflare Workers: API, scheduled campaign runner, queue consumer
- Cloudflare Queues: asynchronous discovery and analysis jobs
- Supabase Postgres: campaigns and leads
- OpenStreetMap: business discovery (ODbL; attribution required)
- PageSpeed Insights API: mobile performance and SEO signals
- Optional OpenAI key is reserved for a later AI enrichment phase; no AI call is required by the current MVP.

## Requirements

- Node.js 20 or newer
- npm
- Cloudflare account
- Supabase account/project

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.dev.vars.example` to `.dev.vars` and fill the values. Use a long random `ADMIN_TOKEN`.
3. Create the Supabase project, then run `supabase/migrations/001_initial_schema.sql` in Supabase SQL Editor.
4. Create the queue in Cloudflare (or with Wrangler after authenticating):

   ```bash
   npx wrangler queues create techparadice-lead-jobs
   ```

5. Start the Worker:

   ```bash
   npm run dev
   ```

6. Open the local URL printed by Wrangler and connect using the `ADMIN_TOKEN` value.

## Required secrets

Set these as Worker secrets for deployment (never put them in frontend code):

```bash
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SECRET_KEY
```

Optional:

```bash
npx wrangler secret put PAGESPEED_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

`SUPABASE_SECRET_KEY` is a privileged server-side secret that bypasses RLS. It must only be used inside the Worker and must never be exposed to the browser.

## Deploy

1. Authenticate:

   ```bash
   npx wrangler login
   ```

2. Create the queue if it does not exist:

   ```bash
   npx wrangler queues create techparadice-lead-jobs
   ```

3. Set the secrets listed above.
4. Deploy:

   ```bash
   npm run deploy
   ```

The cron is configured for 06:00 UTC daily (09:00 in Türkiye during UTC+3). Change the cron in `wrangler.toml` if needed. Cron triggers are UTC.

## API

All admin endpoints except `/api/health` require `Authorization: Bearer <ADMIN_TOKEN>`.

- `GET /api/health`
- `GET /api/stats`
- `GET /api/leads?limit=100`
- `GET /api/campaigns`
- `POST /api/campaigns`
- `POST /api/leads/:id/draft`

Example campaign payload:

```json
{
  "name": "Dubai restaurants - pilot",
  "category": "Restaurants",
  "city": "Dubai",
  "country": "United Arab Emirates",
  "daily_limit": 25
}
```

## Tests

```bash
npm test
```

Tests cover the pure business logic. Live integration tests require real Supabase, OpenStreetMap, PageSpeed, and Cloudflare connectivity and must be run after account setup.

## Important MVP limitations

- OpenStreetMap coverage varies by city and category; it is not a complete business directory or guaranteed lead list.
- The current implementation stores business details available in OpenStreetMap. Coverage and contact fields vary. The dashboard includes OpenStreetMap contributor attribution. It does not scrape private contact data or bypass access controls.
- PageSpeed analysis is queued only for businesses with a website.
- OpenStreetMap public geocoding and Overpass services are community infrastructure with usage policies and no production SLA. Respect their rate limits and attribution requirements. OSM data is licensed under ODbL; review attribution and share-alike obligations for your use case. PageSpeed API usage may be subject to quotas.
- No email or WhatsApp messages are sent. Outreach is draft-only and requires human review and lawful contact permissions.
- This is a single-admin MVP. Before multiple users or client access, add proper Supabase Auth/Cloudflare Access, per-user authorization, audit logs, and stronger rate limiting.
- The Worker is designed around short, asynchronous jobs. Do not convert it into a long-running process.
