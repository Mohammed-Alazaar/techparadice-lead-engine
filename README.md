# TechParadice Lead Engine

A Cloudflare Workers-based business discovery and lead qualification dashboard for TechParadice.

It discovers named businesses from OpenStreetMap, saves public contact and social links, generates Google Maps search links, audits websites with Google PageSpeed Insights, scores opportunities, and drafts outreach messages.

## Current capabilities

- Static dashboard served by the Cloudflare Worker.
- Token-protected API using the `ADMIN_TOKEN` Worker secret.
- Campaign creation and manual campaign reruns from the dashboard.
- Asynchronous discovery and analysis through Cloudflare Queues.
- OpenStreetMap Nominatim geocoding and Overpass business discovery.
- Named-entity filtering at query time, so unnamed OSM objects do not consume the requested result limit.
- Overpass endpoint fallback to reduce failures from an overloaded public instance.
- Public phone, email, website, Instagram, and Facebook details when present in OSM tags.
- Business location coordinates, OpenStreetMap source links, and Google Maps search links.
- Mobile performance and SEO checks through Google PageSpeed Insights.
- Visible campaign states, stored error details, retries, and a dead-letter queue.
- Deterministic lead scoring and editable, draft-only outreach messages.

The system does **not** send email or WhatsApp messages automatically.

## Architecture

- **Cloudflare Workers:** API, dashboard asset delivery, scheduled runner, queue consumer.
- **Cloudflare Queues:** asynchronous discovery and PageSpeed jobs; failed messages are routed to a dead-letter queue after retries.
- **Supabase Postgres:** campaign and lead records.
- **OpenStreetMap:** business discovery and geocoding (ODbL; attribution required).
- **Google PageSpeed Insights:** mobile performance and SEO audit signals.

## Requirements

- Node.js 20 or newer.
- npm.
- Cloudflare account with Workers and Queues enabled.
- Supabase project.

## Supabase setup

Run the migrations in order:

1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_lead_discovery_reliability.sql`

The second migration adds discovery status/error fields, coordinates and map/social links, analysis error visibility, and the `service_role` grants used by the Worker.

Keep Supabase Row Level Security enabled. The privileged Supabase secret is used only by the Worker and must never be put in dashboard JavaScript.

## Local setup

1. Install packages:

   ```bash
   npm install
   ```

2. Copy `.dev.vars.example` to `.dev.vars` and add local values.
3. Start the Worker:

   ```bash
   npm run dev
   ```

4. Open the local URL printed by Wrangler and connect using the `ADMIN_TOKEN` value.

Cloudflare Queues must exist for local queue processing. For a deployed Worker, Wrangler can create the configured dead-letter queue automatically when it applies the consumer configuration.

## Runtime configuration

Set these in **Worker Runtime variables and secrets**, not only in Build variables:

Required secrets:

```bash
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put SUPABASE_SECRET_KEY
```

`SUPABASE_URL` is a non-secret variable already configured in `wrangler.toml`. The `keep_vars = true` setting preserves dashboard-managed non-secret variables during Wrangler deployments.

Optional secrets:

```bash
npx wrangler secret put PAGESPEED_API_KEY
npx wrangler secret put OPENAI_API_KEY
```

`OPENAI_API_KEY` is reserved for future AI enrichment; the current lead discovery path does not depend on it. PageSpeed can run without an API key subject to Google's unauthenticated quota.

## Deploy

From a terminal authenticated to the correct Cloudflare account:

```bash
npm install
npm test
npm run typecheck
npx wrangler queues create techparadice-lead-jobs
npx wrangler deploy
```

The configured dead-letter queue is `techparadice-lead-jobs-dlq`; Wrangler creates it if required when applying the consumer configuration. Configure the required Worker runtime secrets before using the dashboard.

After deployment, open `https://YOUR_WORKER_DOMAIN/api/health`. A ready response reports `ok: true` and successful Supabase connectivity. Then open the dashboard, connect with the Admin Token, and use **Run now** next to a campaign to start discovery immediately.

The scheduled campaign runner runs daily at 06:00 UTC (09:00 in Türkiye during UTC+3). Cron times are UTC.

### GitHub Actions deployment

The repository includes `.github/workflows/validate-deploy.yml`. It runs tests and type checking on pushes to `main`; the deployment job runs only after validation succeeds.

To enable automatic Cloudflare deployment, add these GitHub repository Actions secrets under Settings → Secrets and variables → Actions:

- `CLOUDFLARE_API_TOKEN` — a token with permission to deploy Workers and manage the configured Queues.
- `CLOUDFLARE_ACCOUNT_ID` — the account that owns this Worker.

The workflow explicitly skips deployment when either secret is missing. These GitHub secrets do not replace the Worker runtime secrets: `ADMIN_TOKEN` and `SUPABASE_SECRET_KEY` must already exist under Cloudflare Worker Runtime variables and secrets.

## API

All admin endpoints except `/api/health` require:

```
Authorization: Bearer <ADMIN_TOKEN>
```

- `GET /api/health` — runtime configuration and Supabase connectivity.
- `GET /api/stats` — dashboard totals.
- `GET /api/leads?limit=100` — recent leads.
- `GET /api/campaigns` — campaign run states and errors.
- `POST /api/campaigns` — create and queue a campaign.
- `POST /api/campaigns/:id/run` — queue an existing campaign again.
- `POST /api/leads/:id/draft` — create an outreach draft.

Example campaign body:

```json
{
  "name": "Dubai restaurants - pilot",
  "category": "restaurants",
  "city": "Dubai",
  "country": "United Arab Emirates",
  "daily_limit": 25
}
```

## Tests

```bash
npm test
npm run typecheck
```

Unit tests include a regression test for the previous zero-results bug: unnamed OSM objects must not use up the requested limit before named businesses are extracted.

## Operational and data limitations

- OpenStreetMap coverage varies by city and category. It is not a complete or guaranteed business directory; a result count below the campaign limit does not necessarily mean the search is broken.
- Only public fields actually present in OSM are saved. Missing phone numbers, emails, websites, or social profiles are not fabricated or guessed.
- Public Overpass instances are shared community infrastructure and can be overloaded. The code now falls back across multiple instances, but this does not create a production SLA. Respect each provider's usage policies.
- OSM data is licensed under ODbL. Retain attribution and assess share-alike obligations for your intended commercial use.
- PageSpeed analysis is queued for businesses with a website. Google API quotas and availability apply.
- AI social-profile analysis, multi-tenant SaaS, and automated email/WhatsApp sending are not part of this MVP.
- Outreach is draft-only and requires human review and lawful contact permissions.
- This remains a single-admin MVP. Before selling access to multiple companies, add tenant isolation, proper user authentication and authorization, audit logs, usage limits, and billing.
