-- Subscriptions for Web Push. Only the Edge Function (service role) reads or writes this table.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  person text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

-- No policies on purpose. The anon and authenticated roles cannot select or change rows.
