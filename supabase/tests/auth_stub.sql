-- Tests seulement : imitation minimale du schema « auth » de Supabase
-- (jamais applique en production, ou ce schema existe deja).
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key, email text, email_confirmed_at timestamptz
);
create table if not exists auth.mfa_factors (
  id uuid primary key, user_id uuid not null, factor_type text not null, status text not null
);
create table if not exists auth.sessions (
  id uuid primary key, user_id uuid not null, aal text, not_after timestamptz
);
