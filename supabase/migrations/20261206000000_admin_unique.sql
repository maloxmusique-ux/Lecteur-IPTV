-- Canalix V3.2 : administrateur unique (Supabase Auth + MFA).
-- Remplace le mot de passe partage du portail. Rejouable. Ne supprime ni ne
-- modifie aucune donnee existante (admin_attempts, admin_audit, admin_state,
-- admin_totp_used sont conserves).
--
-- Regles :
--  * une seule ligne dans admin_identity (UUID du compte Supabase Auth) ;
--  * creee une seule fois par admin_initialize (courriel verifie + TOTP verifie) ;
--  * aucune modification ni suppression possible, sauf admin_recover, executable
--    seulement par le proprietaire du projet (editeur SQL du tableau de bord),
--    jamais par l'app, le portail ou les fonctions serveur ;
--  * aucun acces pour anon et authenticated (RLS sans politique).

create table if not exists public.admin_identity (
  singleton       boolean primary key default true check (singleton),
  user_id         uuid not null unique,
  email           text not null,
  initialized_at  timestamptz not null default now(),
  recovered_at    timestamptz
);

alter table public.admin_identity enable row level security;
revoke all on public.admin_identity from public, anon, authenticated, service_role;
grant select on public.admin_identity to service_role;

-- Garde-fou : aucune modification ni suppression hors de admin_recover.
create or replace function public.admin_identity_guard()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('canalix.admin_recovery', true), '') <> 'on' then
    raise exception 'admin_identity_locked' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists admin_identity_guard on public.admin_identity;
create trigger admin_identity_guard before update or delete on public.admin_identity
for each row execute function public.admin_identity_guard();

-- Le compte peut-il devenir administrateur ? (courriel verifie, TOTP verifie)
create or replace function public.admin_account_problem(p_user_id uuid, p_email text)
returns text
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_confirmed timestamptz;
begin
  select email, email_confirmed_at into v_email, v_confirmed from auth.users where id = p_user_id;
  if not found then return 'unknown_user'; end if;
  if lower(coalesce(v_email, '')) <> lower(trim(p_email)) then return 'email_mismatch'; end if;
  if v_confirmed is null then return 'email_not_verified'; end if;
  if not exists (select 1 from auth.mfa_factors
                 where user_id = p_user_id and factor_type::text = 'totp' and status::text = 'verified') then
    return 'mfa_required';
  end if;
  return null;
end;
$$;

-- Initialisation unique. Erreurs : already_initialized, unknown_user,
-- email_mismatch, email_not_verified, mfa_required, mfa_session_required.
create or replace function public.admin_initialize(p_user_id uuid, p_email text, p_session_id uuid, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_problem text;
begin
  -- Verrou de table : deux initialisations simultanees ne peuvent pas
  -- reussir toutes les deux.
  lock table public.admin_identity in exclusive mode;
  if exists (select 1 from public.admin_identity) then
    raise exception 'already_initialized' using errcode = 'P0001';
  end if;
  v_problem := public.admin_account_problem(p_user_id, p_email);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  if not exists (select 1 from auth.sessions where id = p_session_id and user_id = p_user_id
                 and aal::text = 'aal2' and (not_after is null or not_after > now())) then
    raise exception 'mfa_session_required' using errcode = 'P0001';
  end if;
  insert into public.admin_identity(user_id, email) values (p_user_id, lower(trim(p_email)));
  insert into public.admin_audit(action, target, detail, ip_hash)
  values ('admin_initialized', null, jsonb_build_object('user_id', p_user_id), p_ip_hash);
  return jsonb_build_object('user_id', p_user_id, 'initialized', true);
end;
$$;

-- Autorisation de chaque appel du tableau de bord. Renvoie 'ok' ou la raison
-- du refus : not_initialized, not_admin, email_not_verified, mfa_required,
-- session_revoked.
create or replace function public.admin_authorize(p_user_id uuid, p_session_id uuid, p_iat bigint)
returns text
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_admin public.admin_identity%rowtype;
  v_problem text;
  v_revoked bigint;
begin
  select * into v_admin from public.admin_identity;
  if not found then return 'not_initialized'; end if;
  if v_admin.user_id <> p_user_id then return 'not_admin'; end if;
  v_problem := public.admin_account_problem(p_user_id, v_admin.email);
  if v_problem is not null then
    return case v_problem when 'mfa_required' then 'mfa_required'
                          when 'email_not_verified' then 'email_not_verified' else 'not_admin' end;
  end if;
  -- Session encore ouverte chez Supabase Auth et validee par le TOTP.
  if not exists (select 1 from auth.sessions where id = p_session_id and user_id = p_user_id
                 and (not_after is null or not_after > now())) then
    return 'session_revoked';
  end if;
  if not exists (select 1 from auth.sessions where id = p_session_id and aal::text = 'aal2') then
    return 'mfa_required';
  end if;
  -- « Se deconnecter partout » : jetons emis avant cette date refuses.
  select coalesce((value #>> '{}')::bigint, 0) into v_revoked from public.admin_state where key = 'revoked_before';
  if coalesce(v_revoked, 0) > p_iat * 1000 then return 'session_revoked'; end if;
  return 'ok';
end;
$$;

-- Recuperation controlee (compte perdu, telephone TOTP perdu) : remplace
-- l'UUID autorise. Executable SEULEMENT par le proprietaire du projet dans
-- l'editeur SQL de Supabase (role postgres), jamais par service_role.
-- Le nouveau compte doit avoir un courriel verifie et un TOTP verifie.
-- Toutes les sessions administrateur existantes sont revoquees.
create or replace function public.admin_recover(p_new_user_id uuid, p_email text, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_problem text;
  v_old uuid;
begin
  if p_confirm is distinct from 'JE REMPLACE L ADMINISTRATEUR CANALIX' then
    raise exception 'confirmation_required' using errcode = 'P0001';
  end if;
  v_problem := public.admin_account_problem(p_new_user_id, p_email);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  select user_id into v_old from public.admin_identity for update;
  if not found then
    raise exception 'not_initialized' using errcode = 'P0001';
  end if;
  perform set_config('canalix.admin_recovery', 'on', true);
  update public.admin_identity
     set user_id = p_new_user_id, email = lower(trim(p_email)), recovered_at = now();
  perform set_config('canalix.admin_recovery', 'off', true);
  insert into public.admin_state(key, value, updated_at)
  values ('revoked_before', to_jsonb((extract(epoch from now()) * 1000)::bigint), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.admin_audit(action, target, detail)
  values ('admin_recovered', null, jsonb_build_object('old_user_id', v_old, 'new_user_id', p_new_user_id));
  return jsonb_build_object('user_id', p_new_user_id, 'recovered', true);
end;
$$;

revoke all on function public.admin_identity_guard() from public, anon, authenticated, service_role;
revoke all on function public.admin_account_problem(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.admin_initialize(uuid, text, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_initialize(uuid, text, uuid, text) to service_role;
revoke all on function public.admin_authorize(uuid, uuid, bigint) from public, anon, authenticated;
grant execute on function public.admin_authorize(uuid, uuid, bigint) to service_role;
revoke all on function public.admin_recover(uuid, text, text) from public, anon, authenticated, service_role;
