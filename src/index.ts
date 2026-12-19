import {
  buildOutreachDraft,
  buildOverpassQuery,
  extractOsmLeads,
  normalizeWebsite,
  scoreLead,
  validateCampaign
} from './core.mjs';

interface Env {
  ASSETS: Fetcher;
  LEAD_JOBS: Queue;
  ADMIN_TOKEN: string;
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  PAGESPEED_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  APP_ENV?: string;
}

type DiscoverJob = {
  type: 'discover';
  campaignId: string;
  query: string;
  limit: number;
  city: string;
  country: string;
  category: string;
  areaId: number;
};
type AnalyzeJob = { type: 'analyze'; leadId: string; website: string };
type Job = DiscoverJob | AnalyzeJob;

const QUEUE_NAME = 'techparadice-lead-jobs';
const DLQ_NAME = 'techparadice-lead-jobs-dlq';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

const errorMessage = (error: unknown) =>
  (error instanceof Error ? error.message : String(error || 'Unexpected error')).slice(0, 1500);

async function db(
  env: Env,
  table: string,
  options: { method?: string; query?: string; body?: unknown; prefer?: string } = {}
) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY as Worker runtime variables/secrets.');
  }

  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${table}${options.query ? `?${options.query}` : ''}`;
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
      'content-type': 'application/json',
      ...(options.prefer ? { Prefer: options.prefer } : {})
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });

  const responseText = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${responseText.slice(0, 500)}`);
  return responseText ? JSON.parse(responseText) : null;
}

function isAuthorized(request: Request, env: Env) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  return Boolean(env.ADMIN_TOKEN && token && token === env.ADMIN_TOKEN);
}

async function updateCampaignRun(env: Env, campaignId: string, fields: Record<string, unknown>) {
  await db(env, 'campaigns', {
    method: 'PATCH',
    query: `id=eq.${campaignId}`,
    body: fields,
    prefer: 'return=minimal'
  });
}

async function enqueueCampaign(env: Env, campaign: any) {
  const payload: DiscoverJob = {
    type: 'discover',
    campaignId: campaign.id,
    query: `${campaign.category} in ${campaign.city}, ${campaign.country}`,
    limit: campaign.daily_limit,
    city: campaign.city,
    country: campaign.country,
    category: campaign.category,
    areaId: Number(campaign.osm_area_id)
  };

  await updateCampaignRun(env, campaign.id, {
    last_run_status: 'queued',
    last_run_error: null
  });

  try {
    await env.LEAD_JOBS.send(payload);
  } catch (error) {
    await updateCampaignRun(env, campaign.id, {
      last_run_status: 'queue_failed',
      last_run_error: errorMessage(error)
    });
    throw error;
  }
}

async function api(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });

  if (url.pathname === '/api/health') {
    const configured = Boolean(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY && env.ADMIN_TOKEN);
    if (!configured) {
      return json({
        ok: false,
        service: 'techparadice-lead-engine',
        configured: false,
        checks: { supabase: 'not_configured', admin_token: Boolean(env.ADMIN_TOKEN), queue: Boolean(env.LEAD_JOBS) }
      }, 503);
    }
    try {
      await db(env, 'campaigns', { query: 'select=id&limit=1' });
      return json({
        ok: true,
        service: 'techparadice-lead-engine',
        configured: true,
        checks: { supabase: 'ok', admin_token: true, queue: Boolean(env.LEAD_JOBS) }
      });
    } catch {
      return json({
        ok: false,
        service: 'techparadice-lead-engine',
        configured: true,
        checks: { supabase: 'error', admin_token: true, queue: Boolean(env.LEAD_JOBS) }
      }, 503);
    }
  }

  if (!isAuthorized(request, env)) return json({ error: 'Unauthorized. Add your dashboard token.' }, 401);

  try {
    if (request.method === 'GET' && url.pathname === '/api/stats') {
      const [leads, campaigns] = await Promise.all([
        db(env, 'leads', { query: 'select=id,lead_score,status&limit=1000' }),
        db(env, 'campaigns', { query: 'select=id,status&limit=500' })
      ]);
      const rows = leads ?? [];
      return json({
        total_leads: rows.length,
        qualified_leads: rows.filter((lead: any) => (lead.lead_score ?? 0) >= 30).length,
        high_potential: rows.filter((lead: any) => (lead.lead_score ?? 0) >= 60).length,
        active_campaigns: (campaigns ?? []).filter((campaign: any) => campaign.status === 'active').length
      });
    }

    if (request.method === 'GET' && url.pathname === '/api/leads') {
      const requestedLimit = Number(url.searchParams.get('limit') ?? 100);
      const safeLimit = Number.isFinite(requestedLimit)
        ? Math.max(1, Math.min(Math.floor(requestedLimit), 250))
        : 100;
      const query = new URLSearchParams({
        select: '*',
        order: 'created_at.desc',
        limit: String(safeLimit)
      });
      if (url.searchParams.get('tier')) query.set('lead_tier', `eq.${url.searchParams.get('tier')}`);
      if (url.searchParams.get('status')) query.set('status', `eq.${url.searchParams.get('status')}`);
      return json(await db(env, 'leads', { query: query.toString() }));
    }

    if (request.method === 'GET' && url.pathname === '/api/campaigns') {
      return json(await db(env, 'campaigns', { query: 'select=*&order=created_at.desc&limit=100' }));
    }

    if (request.method === 'POST' && url.pathname === '/api/campaigns') {
      const body = await request.json();
      const validated = validateCampaign(body);
      if (!validated.valid) return json({ error: 'Invalid campaign', details: validated.errors }, 400);

      const areaId = await resolveOsmArea(validated.value.city, validated.value.country);
      const [campaign] = await db(env, 'campaigns', {
        method: 'POST',
        query: 'select=*',
        body: {
          ...validated.value,
          osm_area_id: areaId,
          status: 'active',
          last_run_status: 'queued',
          last_run_error: null
        },
        prefer: 'return=representation'
      });

      try {
        await env.LEAD_JOBS.send({
          type: 'discover',
          campaignId: campaign.id,
          query: `${campaign.category} in ${campaign.city}, ${campaign.country}`,
          limit: campaign.daily_limit,
          city: campaign.city,
          country: campaign.country,
          category: campaign.category,
          areaId
        } satisfies DiscoverJob);
      } catch (error) {
        await updateCampaignRun(env, campaign.id, {
          last_run_status: 'queue_failed',
          last_run_error: errorMessage(error)
        });
        throw error;
      }

      return json({ campaign, queued: true }, 201);
    }

    const runMatch = url.pathname.match(/^\/api\/campaigns\/([a-f0-9-]+)\/run$/i);
    if (request.method === 'POST' && runMatch) {
      const [campaign] = await db(env, 'campaigns', {
        query: `id=eq.${runMatch[1]}&select=*`
      });
      if (!campaign) return json({ error: 'Campaign not found' }, 404);
      if (!campaign.osm_area_id) {
        const areaId = await resolveOsmArea(campaign.city, campaign.country);
        campaign.osm_area_id = areaId;
        await db(env, 'campaigns', {
          method: 'PATCH',
          query: `id=eq.${campaign.id}`,
          body: { osm_area_id: areaId },
          prefer: 'return=minimal'
        });
      }
      await enqueueCampaign(env, campaign);
      return json({ queued: true, campaign_id: campaign.id });
    }

    const draftMatch = url.pathname.match(/^\/api\/leads\/([a-f0-9-]+)\/draft$/i);
    if (request.method === 'POST' && draftMatch) {
      const [lead] = await db(env, 'leads', { query: `id=eq.${draftMatch[1]}&select=*` });
      if (!lead) return json({ error: 'Lead not found' }, 404);
      const draft = buildOutreachDraft(lead);
      await db(env, 'leads', {
        method: 'PATCH',
        query: `id=eq.${draftMatch[1]}`,
        body: { outreach_draft: draft },
        prefer: 'return=minimal'
      });
      return json({ draft });
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    return json({ error: errorMessage(error) }, 500);
  }
}

const CATEGORY_TAGS: Record<string, string> = {
  restaurants: '"amenity"~"^(restaurant|cafe|fast_food|bar|pub)$"',
  restaurant: '"amenity"~"^(restaurant|cafe|fast_food|bar|pub)$"',
  cafes: '"amenity"~"^(cafe|coffee_shop)$"',
  clinics: '"amenity"~"^(clinic|doctors|dentist)$"',
  healthcare: '"amenity"~"^(clinic|doctors|dentist|hospital)$"',
  real_estate: '"office"="estate_agent"',
  'real estate': '"office"="estate_agent"',
  lawyers: '"office"="lawyer"',
  accountants: '"office"="accountant"',
  professional_services: '"office"~"^(lawyer|accountant|consulting)$"',
  'professional services': '"office"~"^(lawyer|accountant|consulting)$"'
};

async function resolveOsmArea(city: string, country: string): Promise<number> {
  const query = encodeURIComponent(`${city}, ${country}`);
  const response = await fetch(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&q=${query}`,
    {
      headers: {
        'user-agent': 'TechParadiceLeadEngine/0.2 (mohammed.alazaar@techparadice.com)',
        accept: 'application/json'
      },
      signal: AbortSignal.timeout(15000)
    }
  );
  if (!response.ok) throw new Error(`OpenStreetMap geocoding failed (${response.status}). Try again shortly.`);

  const results: any[] = await response.json();
  const relations = results.filter(item => item.osm_type === 'relation' && item.osm_id);
  const match =
    relations.find(item => item.class === 'boundary' && item.type === 'administrative') ??
    relations.find(item => item.class === 'boundary') ??
    relations[0];

  if (!match) {
    throw new Error(`Could not find an OpenStreetMap administrative boundary for ${city}, ${country}. Check the city/country spelling.`);
  }

  const areaId = 3_600_000_000 + Number(match.osm_id);
  if (!Number.isSafeInteger(areaId)) throw new Error('OpenStreetMap returned an invalid area identifier.');
  return areaId;
}

async function fetchOverpassElements(query: string): Promise<any[]> {
  const failures: string[] = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'user-agent': 'TechParadiceLeadEngine/0.2 (mohammed.alazaar@techparadice.com)',
          accept: 'application/json'
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(35000)
      });

      const responseText = await response.text();
      if (!response.ok) {
        failures.push(`${new URL(endpoint).hostname}: HTTP ${response.status} ${responseText.slice(0, 160)}`);
        continue;
      }

      let payload: any;
      try {
        payload = JSON.parse(responseText);
      } catch {
        failures.push(`${new URL(endpoint).hostname}: invalid JSON response ${responseText.slice(0, 160)}`);
        continue;
      }

      if (!Array.isArray(payload.elements)) {
        failures.push(`${new URL(endpoint).hostname}: response did not contain an elements array`);
        continue;
      }

      return payload.elements;
    } catch (error) {
      failures.push(`${new URL(endpoint).hostname}: ${errorMessage(error)}`);
    }
  }

  throw new Error(`All OpenStreetMap search endpoints failed. ${failures.join(' | ')}`);
}

async function discover(job: DiscoverJob, env: Env) {
  const tagFilter = CATEGORY_TAGS[job.category.toLowerCase().trim()];
  if (!tagFilter) {
    throw new Error(`Category "${job.category}" is not supported. Supported categories: restaurants, cafes, clinics, healthcare, real estate, lawyers, accountants, professional services.`);
  }

  await updateCampaignRun(env, job.campaignId, {
    last_run_status: 'running',
    last_run_started_at: new Date().toISOString(),
    last_run_error: null
  });

  const areaId = job.areaId || await resolveOsmArea(job.city, job.country);
  const query = buildOverpassQuery(areaId, tagFilter, job.limit);
  const elements = await fetchOverpassElements(query);
  const leads = extractOsmLeads(elements, job, job.limit);

  const saved = leads.length
    ? await db(env, 'leads', {
        method: 'POST',
        query: 'on_conflict=source_id&select=id,website',
        body: leads,
        prefer: 'resolution=merge-duplicates,return=representation'
      })
    : [];

  const savedRows = Array.isArray(saved) ? saved : [];
  const analysisJobs = savedRows
    .filter((lead: any) => lead.website)
    .map((lead: any) => ({
      body: { type: 'analyze', leadId: lead.id, website: lead.website } satisfies AnalyzeJob
    }));

  for (let index = 0; index < analysisJobs.length; index += 100) {
    await env.LEAD_JOBS.sendBatch(analysisJobs.slice(index, index + 100));
  }

  await updateCampaignRun(env, job.campaignId, {
    last_run_at: new Date().toISOString(),
    last_run_status: 'completed',
    last_run_error: null,
    last_discovered_count: savedRows.length
  });
}

async function analyze(job: AnalyzeJob, env: Env) {
  const key = env.PAGESPEED_API_KEY ? `&key=${encodeURIComponent(env.PAGESPEED_API_KEY)}` : '';
  const endpoint =
    `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(job.website)}&strategy=mobile&category=PERFORMANCE&category=SEO&fields=lighthouseResult(categories(performance(score),seo(score)))${key}`;
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw new Error(`PageSpeed API failed (${response.status}) for ${job.website}`);

  const report: any = await response.json();
  const categories = report.lighthouseResult?.categories ?? {};
  if (!categories.performance || !categories.seo) {
    throw new Error(`PageSpeed did not return performance and SEO scores for ${job.website}`);
  }

  const audit = {
    performance_score: Math.round((categories.performance.score ?? 0) * 100),
    seo_score: Math.round((categories.seo.score ?? 0) * 100)
  };
  const [existing] = await db(env, 'leads', {
    query: `id=eq.${job.leadId}&select=phone,email,website`
  });
  if (!existing) return;

  const scored = scoreLead({
    ...existing,
    ...audit,
    has_contact: Boolean(existing.phone || existing.email)
  });

  await db(env, 'leads', {
    method: 'PATCH',
    query: `id=eq.${job.leadId}`,
    body: {
      ...audit,
      lead_score: scored.score,
      lead_tier: scored.tier,
      opportunity_reasons: scored.reasons,
      analyzed_at: new Date().toISOString(),
      analysis_error: null
    },
    prefer: 'return=minimal'
  });
}

async function recordRetry(env: Env, job: Job, error: unknown) {
  const message = errorMessage(error);
  try {
    if (job.type === 'discover') {
      await updateCampaignRun(env, job.campaignId, {
        last_run_status: 'retrying',
        last_run_error: message
      });
    } else {
      await db(env, 'leads', {
        method: 'PATCH',
        query: `id=eq.${job.leadId}`,
        body: { analysis_error: message },
        prefer: 'return=minimal'
      });
    }
  } catch (recordError) {
    console.error('Could not persist queue failure state', recordError);
  }
}

async function handleDeadLetter(batch: MessageBatch<Job>, env: Env) {
  for (const message of batch.messages) {
    try {
      if (message.body.type === 'discover') {
        await updateCampaignRun(env, message.body.campaignId, {
          last_run_status: 'failed',
          last_run_error: `Discovery failed after all queue retries: ${errorMessage('The external search or database operation repeatedly failed.')}`
        });
      } else {
        await db(env, 'leads', {
          method: 'PATCH',
          query: `id=eq.${message.body.leadId}`,
          body: { analysis_error: 'Website analysis failed after all queue retries.' },
          prefer: 'return=minimal'
        });
      }
    } catch (error) {
      console.error('Could not persist dead-letter failure', error);
    } finally {
      message.ack();
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return api(request, env);
    return env.ASSETS.fetch(request);
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      const campaigns = await db(env, 'campaigns', {
        query: 'select=*&status=eq.active&limit=50'
      });
      for (const campaign of campaigns ?? []) {
        try {
          await enqueueCampaign(env, campaign);
        } catch (error) {
          console.error(`Could not enqueue campaign ${campaign.id}`, error);
        }
      }
    })());
  },

  async queue(batch: MessageBatch<Job>, env: Env) {
    if (batch.queue === DLQ_NAME) {
      await handleDeadLetter(batch, env);
      return;
    }

    for (const message of batch.messages) {
      try {
        if (message.body.type === 'discover') {
          await discover(message.body, env);
        } else {
          await analyze(message.body, env);
        }
        message.ack();
      } catch (error) {
        console.error('Queue job failed', {
          queue: batch.queue,
          attempts: message.attempts,
          job: message.body.type,
          error: errorMessage(error)
        });
        await recordRetry(env, message.body, error);
        message.retry();
      }
    }
  }
};
