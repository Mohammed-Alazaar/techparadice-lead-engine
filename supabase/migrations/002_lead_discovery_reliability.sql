-- Add observability and richer public business presence fields for discovery.
alter table public.campaigns
  add column if not exists last_run_status text not null default 'pending',
  add column if not exists last_run_error text,
  add column if not exists last_run_started_at timestamptz;

alter table public.campaigns
  drop constraint if exists campaigns_last_run_status_check;

alter table public.campaigns
  add constraint campaigns_last_run_status_check
  check (last_run_status in ('pending','queued','running','retrying','completed','failed','queue_failed'));

alter table public.leads
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists maps_url text,
  add column if not exists instagram_url text,
  add column if not exists facebook_url text,
  add column if not exists analysis_error text;

grant select, insert, update on public.campaigns, public.leads to service_role;
