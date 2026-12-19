import { buildOutreachDraft, normalizeWebsite, scoreLead, validateCampaign } from './core.mjs';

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

type Job =
  | { type: 'discover'; campaignId: string; query: string; limit: number; city: string; country: string; category: string; areaId: number }
  | { type: 'analyze'; leadId: string; website: string };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});


async function db(env: Env, table: string, options: { method?: string; query?: string; body?: unknown; prefer?: string } = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY.');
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
  const text = await response.text();
  if (!response.ok) throw new Error(`Supabase ${response.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

function isAuthorized(request: Request, env: Env) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  return Boolean(env.ADMIN_TOKEN && token && token === env.ADMIN_TOKEN);
}

async function api(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (url.pathname === '/api/health') return json({ ok: true, service: 'techparadice-lead-engine', configured: Boolean(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) });
  if (!isAuthorized(request, env)) return json({ error: 'Unauthorized. Add your dashboard token.' }, 401);

  try {
    if (request.method === 'GET' && url.pathname === '/api/stats') {
      const [leads, campaigns] = await Promise.all([
        db(env, 'leads', { query: 'select=id,lead_score,status&limit=1000' }),
        db(env, 'campaigns', { query: 'select=id,status&limit=500' })
      ]);
      const rows = leads ?? [];
      return json({ total_leads: rows.length, qualified_leads: rows.filter((x: any) => (x.lead_score ?? 0) >= 30).length, high_potential: rows.filter((x: any) => (x.lead_score ?? 0) >= 60).length, active_campaigns: (campaigns ?? []).filter((x: any) => x.status === 'active').length });
    }
    if (request.method === 'GET' && url.pathname === '/api/leads') {
      const requestedLimit = Number(url.searchParams.get('limit') ?? 100);
      const safeLimit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(Math.floor(requestedLimit), 250)) : 100;
      const q = new URLSearchParams({ select: '*', order: 'created_at.desc', limit: String(safeLimit) });
      if (url.searchParams.get('tier')) q.set('lead_tier', `eq.${url.searchParams.get('tier')}`);
      if (url.searchParams.get('status')) q.set('status', `eq.${url.searchParams.get('status')}`);
      return json(await db(env, 'leads', { query: q.toString() }));
    }
    if (request.method === 'GET' && url.pathname === '/api/campaigns') {
      return json(await db(env, 'campaigns', { query: 'select=*&order=created_at.desc&limit=100' }));
    }
    if (request.method === 'POST' && url.pathname === '/api/campaigns') {
      const body = await request.json();
      const validated = validateCampaign(body);
      if (!validated.valid) return json({ error: 'Invalid campaign', details: validated.errors }, 400);
      const areaId = await resolveOsmArea(validated.value.city, validated.value.country);
      const [campaign] = await db(env, 'campaigns', { method: 'POST', query: 'select=*', body: { ...validated.value, osm_area_id: areaId, status: 'active' }, prefer: 'return=representation' });
      const query = `${validated.value.category} in ${validated.value.city}, ${validated.value.country}`;
      await env.LEAD_JOBS.send({ type: 'discover', campaignId: campaign.id, query, limit: validated.value.daily_limit, areaId, ...validated.value });
      return json({ campaign, queued: true }, 201);
    }
    const draftMatch = url.pathname.match(/^\/api\/leads\/([a-f0-9-]+)\/draft$/i);
    if (request.method === 'POST' && draftMatch) {
      const [lead] = await db(env, 'leads', { query: `id=eq.${draftMatch[1]}&select=*` });
      if (!lead) return json({ error: 'Lead not found' }, 404);
      const draft = buildOutreachDraft(lead);
      await db(env, 'leads', { method: 'PATCH', query: `id=eq.${draftMatch[1]}`, body: { outreach_draft: draft }, prefer: 'return=minimal' });
      return json({ draft });
    }
    return json({ error: 'Not found' }, 404);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Unexpected server error' }, 500);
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

async function resolveOsmArea(city: string, country: string) {
  const query = encodeURIComponent(`${city}, ${country}`);
  const response = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${query}`, {
    headers: { 'user-agent': 'TechParadiceLeadEngine/0.1 (mohammed.alazaar@techparadice.com)', accept: 'application/json' }
  });
  if (!response.ok) throw new Error(`OpenStreetMap geocoding ${response.status}`);
  const results: any[] = await response.json();
  const match = results.find(item => item.osm_type === 'relation' && ['administrative', 'boundary'].includes(item.class) || item.osm_type === 'relation');
  if (!match) throw new Error(`Could not find an OpenStreetMap administrative boundary for ${city}, ${country}. Try a larger city name.`);
  return 3_600_000_000 + Number(match.osm_id);
}

function osmAddress(tags: Record<string, string>) {
  const parts = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:postcode']].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

async function discover(job: Extract<Job, { type: 'discover' }>, env: Env) {
  const tagFilter = CATEGORY_TAGS[job.category.toLowerCase().trim()];
  if (!tagFilter) throw new Error(`Category "${job.category}" is not mapped yet. Supported categories: restaurants, cafes, clinics, healthcare, real estate, lawyers, accountants, professional services.`);
  const areaId = job.areaId || await resolveOsmArea(job.city, job.country);
  const limit = Math.min(job.limit, 100);
  const query = `[out:json][timeout:25];area(${areaId})->.searchArea;(nwr[${tagFilter}](area.searchArea););out center tags ${limit};`;
  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8', 'user-agent': 'TechParadiceLeadEngine/0.1 (mohammed.alazaar@techparadice.com)' },
    body: `data=${encodeURIComponent(query)}`
  });
  if (!response.ok) throw new Error(`OpenStreetMap Overpass ${response.status}: ${(await response.text()).slice(0, 300)}`);
  const payload: any = await response.json();
  const elements: any[] = (payload.elements ?? []).slice(0, limit);
  const leads = elements.flatMap(element => {
    const tags = element.tags ?? {};
    if (!tags.name) return [];
    const website = normalizeWebsite(tags.website || tags['contact:website']);
    const phone = tags.phone || tags['contact:phone'] || null;
    const email = tags.email || tags['contact:email'] || null;
    const initialScore = scoreLead({ website, phone, email, has_contact: Boolean(phone || email) });
    return [{
      source_id: `osm:${element.type}:${element.id}`,
      osm_type: element.type,
      osm_id: element.id,
      name: tags.name,
      address: osmAddress(tags),
      city: job.city,
      country: job.country,
      category: job.category,
      website,
      source_url: `https://www.openstreetmap.org/${element.type}/${element.id}`,
      phone,
      email,
      lead_score: initialScore.score,
      lead_tier: initialScore.tier,
      opportunity_reasons: initialScore.reasons,
      source: 'openstreetmap',
      campaign_id: job.campaignId,
      status: 'new'
    }];
  });
  const saved = leads.length
    ? await db(env, 'leads', { method: 'POST', query: 'on_conflict=source_id&select=id,website', body: leads, prefer: 'resolution=merge-duplicates,return=representation' })
    : [];
  const analysisJobs = (saved ?? []).filter((lead: any) => lead.website).map((lead: any) => ({ body: { type: 'analyze', leadId: lead.id, website: lead.website } }));
  for (let index = 0; index < analysisJobs.length; index += 100) {
    await env.LEAD_JOBS.sendBatch(analysisJobs.slice(index, index + 100));
  }
  await db(env, 'campaigns', { method: 'PATCH', query: `id=eq.${job.campaignId}`, body: { last_run_at: new Date().toISOString(), last_discovered_count: (saved ?? []).length }, prefer: 'return=minimal' });
}
async function analyze(job: Extract<Job, { type: 'analyze' }>, env: Env) {
  const key = env.PAGESPEED_API_KEY ? `&key=${encodeURIComponent(env.PAGESPEED_API_KEY)}` : '';
  const endpoint = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(job.website)}&strategy=mobile&category=PERFORMANCE&category=SEO&fields=lighthouseResult(categories(performance(score),seo(score)))${key}`;
  const response = await fetch(endpoint);
  if (!response.ok) throw new Error(`PageSpeed ${response.status}`);
  const report: any = await response.json();
  const categories = report.lighthouseResult?.categories ?? {};
  const performance = Math.round((categories.performance?.score ?? 0) * 100);
  const seo = Math.round((categories.seo?.score ?? 0) * 100);
  const audit = { performance_score: performance, seo_score: seo };
  const [existing] = await db(env, 'leads', { query: `id=eq.${job.leadId}&select=phone,email,website` });
  const scored = scoreLead({ ...existing, ...audit, has_contact: Boolean(existing?.phone || existing?.email) });
  await db(env, 'leads', { method: 'PATCH', query: `id=eq.${job.leadId}`, body: { ...audit, lead_score: scored.score, lead_tier: scored.tier, opportunity_reasons: scored.reasons, analyzed_at: new Date().toISOString() }, prefer: 'return=minimal' });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return api(request, env);
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      const campaigns = await db(env, 'campaigns', { query: 'select=*&status=eq.active&limit=50' });
      for (const campaign of campaigns ?? []) {
        const query = `${campaign.category} in ${campaign.city}, ${campaign.country}`;
        await env.LEAD_JOBS.send({ type: 'discover', campaignId: campaign.id, query, limit: campaign.daily_limit, areaId: campaign.osm_area_id, ...campaign });
      }
    })());
  },
  async queue(batch: MessageBatch<Job>, env: Env) {
    for (const message of batch.messages) {
      try {
        if (message.body.type === 'discover') await discover(message.body, env);
        else if (message.body.type === 'analyze') await analyze(message.body, env);
        message.ack();
      } catch (error) {
        console.error('Queue job failed', error);
        message.retry();
      }
    }
  }
};
