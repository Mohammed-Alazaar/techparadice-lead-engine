create extension if not exists pgcrypto;

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  country text not null,
  city text not null,
  category text not null,
  osm_area_id bigint,
  daily_limit integer not null default 25 check (daily_limit between 1 and 100),
  status text not null default 'active' check (status in ('active','paused','completed')),
  last_run_at timestamptz,
  last_discovered_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  source_id text unique not null,
  osm_type text,
  osm_id bigint,
  name text not null,
  contact_name text,
  address text,
  city text,
  country text,
  category text,
  website text,
  source_url text,
  phone text,
  email text,
  performance_score integer,
  seo_score integer,
  lead_score integer not null default 0,
  lead_tier text not null default 'low' check (lead_tier in ('low','medium','high')),
  opportunity_reasons jsonb not null default '[]'::jsonb,
  outreach_draft text,
  source text not null default 'manual',
  campaign_id uuid references public.campaigns(id) on delete set null,
  status text not null default 'new' check (status in ('new','qualified','contacted','replied','meeting','won','lost','do_not_contact')),
  analyzed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists leads_created_at_idx on public.leads(created_at desc);
create index if not exists leads_score_idx on public.leads(lead_score desc);
create index if not exists leads_campaign_idx on public.leads(campaign_id);
create index if not exists campaigns_status_idx on public.campaigns(status);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

drop trigger if exists leads_set_updated_at on public.leads;
create trigger leads_set_updated_at before update on public.leads for each row execute function public.set_updated_at();

-- This MVP uses the Supabase secret key only from the server-side Worker.
-- No anon/authenticated table access is granted. Never expose the service key in the browser.
alter table public.campaigns enable row level security;
alter table public.leads enable row level security;
revoke all on public.campaigns from anon, authenticated;
revoke all on public.leads from anon, authenticated;
