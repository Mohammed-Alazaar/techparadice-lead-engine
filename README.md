# TechParadice Lead Engine

Automated lead discovery and qualification workspace for TechParadice.

## Initial MVP

This repository is the starting point for a deployable lead-generation system. The first release is designed around:
- Business discovery by country, city, and category.
- Website performance and basic SEO analysis.
- Rule-based lead scoring.
- Lead storage and campaign tracking.
- Personalized outreach drafts (manual approval before sending).
- Scheduled, bounded discovery jobs.

## Planned architecture

- TypeScript application code
- Cloudflare Workers for API and scheduled entry points
- Cloudflare Queues for bounded background processing
- Supabase PostgreSQL for persistent lead and campaign data
- OpenStreetMap-based discovery adapters, subject to provider usage policies

## Status

Initial repository setup. Live integrations require credentials and deployment configuration; no credentials are committed.

## Security

Never commit API keys, database passwords, access tokens, or production secrets. Configure them as environment secrets in the deployment provider.

## Development

See the project documentation and package scripts as implementation files are added.
