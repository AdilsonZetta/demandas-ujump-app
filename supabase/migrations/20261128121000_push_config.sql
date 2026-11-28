-- Private settings for the ujump-push function (VAPID keys, send secret).
-- Used when the function secrets cannot be set from the dashboard or CLI.
-- RLS on and no policies: only the service role reads it. Values are inserted out of band, never committed.

create table if not exists public.push_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
revoke all on public.push_subscriptions from anon, authenticated;
