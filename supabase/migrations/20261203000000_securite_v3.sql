-- Canalix V3 : portail (codes a 6 chiffres non reutilisables, deconnexion
-- de toutes les sessions). Rejouable, aucune donnee supprimee ni modifiee.

-- Pas de temps (30 s) des codes deja utilises : un code ne sert qu'une fois.
create table if not exists public.admin_totp_used (
  step        bigint primary key,
  created_at  timestamptz not null default now()
);

-- Reglages du portail (ex. : sessions revoquees avant une date).
create table if not exists public.admin_state (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

alter table public.admin_totp_used enable row level security;
alter table public.admin_state     enable row level security;

grant all on public.admin_totp_used, public.admin_state to service_role;
revoke all on public.admin_totp_used, public.admin_state from anon, authenticated;
