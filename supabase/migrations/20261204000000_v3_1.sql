-- Canalix V3.1 : codes cadeaux atomiques, limites de requetes, statistiques
-- agregees, contestations, raison du refus d'essai.
-- Rejouable (if not exists / or replace). Aucune donnee supprimee ni modifiee.

-- Pourquoi un appareil n'a pas eu d'essai (deja utilise, limite du reseau).
alter table public.devices add column if not exists trial_note text;

-- Contestations Stripe (pour les statistiques).
create table if not exists public.stripe_disputes (
  id          text primary key,           -- id Stripe de la contestation
  mac         text,                       -- sans lien force : l'appareil peut etre supprime
  amount_cents integer not null,
  currency    text not null default 'cad',
  status      text,
  created_at  timestamptz not null default now()
);

-- -------------------------------------------------------------- Limites
-- Compteur par cle et par fenetre de temps (ex. « lic:ip:<empreinte> »).
create table if not exists public.rate_limits (
  key           text not null,
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);

-- Compte une requete et dit si elle est permise. Atomique (une seule
-- instruction), donc juste meme avec des requetes simultanees.
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits integer;
begin
  insert into rate_limits(key, window_start, hits) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set hits = rate_limits.hits + 1
  returning hits into v_hits;
  -- Menage occasionnel des vieilles fenetres.
  if random() < 0.01 then
    delete from rate_limits where window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end;
$$;

-- -------------------------------------------------------- Codes cadeaux
-- Consommation du code ET activation de la licence dans la meme transaction :
-- si l'activation echoue, le code reste disponible. Le code et la licence
-- sont verrouilles : deux demandes simultanees passent l'une apres l'autre.
-- Renvoie la duree offerte (0 = a vie). Erreurs : invalid_code,
-- already_redeemed, used, already_subscribed, already_lifetime, unknown_device.
create or replace function public.redeem_and_grant(p_code text, p_mac text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code   promo_codes%rowtype;
  v_lic    licenses%rowtype;
  v_active boolean := false;
  v_base   timestamptz;
  v_exp    timestamptz;
  v_plan   text;
begin
  -- Verrou sur l'appareil : deux codes simultanes pour le meme appareil
  -- s'appliquent l'un apres l'autre (les durees s'additionnent).
  perform 1 from devices where mac = p_mac for update;
  if not found then
    raise exception 'unknown_device' using errcode = 'P0001';
  end if;
  select * into v_code from promo_codes where code = p_code for update;
  if not found or v_code.disabled then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  if exists (select 1 from redemptions where code = p_code and mac = p_mac) then
    raise exception 'already_redeemed' using errcode = 'P0001';
  end if;
  if v_code.uses >= v_code.max_uses then
    raise exception 'used' using errcode = 'P0001';
  end if;

  select * into v_lic from licenses where mac = p_mac for update;
  if found then
    v_active := v_lic.status <> 'expired' and (v_lic.expires_at is null or v_lic.expires_at > now());
    if v_active and v_lic.source <> 'gift' and v_lic.auto_renew then
      raise exception 'already_subscribed' using errcode = 'P0001';
    end if;
    if v_active and v_lic.plan = 'lifetime' then
      raise exception 'already_lifetime' using errcode = 'P0001';
    end if;
  end if;

  if v_code.months > 0 then
    v_base := case when v_active and v_lic.expires_at is not null then v_lic.expires_at else now() end;
    v_exp := v_base + make_interval(months => v_code.months);
  end if;
  v_plan := case v_code.months when 0 then 'lifetime' when 1 then 'monthly' when 3 then 'quarterly'
                                when 6 then 'semiannual' when 12 then 'yearly' else 'monthly' end;

  insert into redemptions(code, mac) values (p_code, p_mac);
  update promo_codes set uses = uses + 1 where code = p_code;
  insert into licenses(mac, plan, status, expires_at, auto_renew, source, stripe_subscription_id, note, updated_at)
  values (p_mac, v_plan, 'active', v_exp, false, 'gift', null, 'Code ' || p_code, now())
  on conflict (mac) do update set
    plan = excluded.plan, status = excluded.status, expires_at = excluded.expires_at,
    auto_renew = false, source = 'gift', stripe_subscription_id = null,
    note = excluded.note, updated_at = now();
  return v_code.months;
end;
$$;

-- --------------------------------------------------------- Statistiques
-- Calculees par la base (pas de tables entieres envoyees au portail).
create or replace view public.admin_stats with (security_invoker = true) as
with lic as (
  select l.*, (l.status <> 'expired' and (l.expires_at is null or l.expires_at > now())) as active
  from licenses l
)
select
  (select count(*) from devices)                                                    as devices,
  (select count(*) from devices where last_seen_at > now() - interval '30 days')    as devices_active_30d,
  (select count(*) from devices d where d.trial_ends_at > now()
     and not exists (select 1 from licenses l where l.mac = d.mac))                 as trials,
  (select count(*) from lic where active)                                           as active,
  (select count(*) from lic where active and source in ('stripe','apple','google')) as paying,
  (select count(*) from lic where active and source = 'gift')                       as gifted,
  (select count(*) from lic where active and plan = 'lifetime')                     as lifetime,
  (select count(*) from lic where active and auto_renew)                            as renewing,
  (select count(*) from lic where not active)                                       as expired,
  (select count(*) from redemptions)                                                as codes_used,
  (select count(*) from stripe_disputes)                                            as disputes,
  (select count(*) from devices where trial_note is not null
     and created_at > now() - interval '30 days')                                   as trials_refused_30d;

create or replace view public.admin_revenue with (security_invoker = true) as
with p as (
  select amount_cents, created_at as at, plan from payments
  union all
  select amount_cents, paid_at as at, plan from payments_archive
)
select
  coalesce(sum(amount_cents) filter (where at >= date_trunc('month', now())), 0)  as month,
  coalesce(sum(amount_cents) filter (where at >= date_trunc('year', now())), 0)   as year,
  coalesce(sum(amount_cents), 0)                                                  as total,
  coalesce(sum(amount_cents) filter (where plan = 'lifetime'), 0)                 as lifetime,
  coalesce(-sum(amount_cents) filter (where amount_cents < 0), 0)                 as refunds,
  (select coalesce(sum(amount_cents), 0) from stripe_disputes)                    as disputed
from p;

-- Revenus Stripe par systeme (appareils supprimes : « supprime »).
create or replace view public.admin_revenue_platform with (security_invoker = true) as
select coalesce(split_part(lower(d.platform), ' ', 1), 'supprime') as platform,
       sum(p.amount_cents) as cents, count(*) as payments
from payments p left join devices d on d.mac = p.mac
group by 1
union all
select 'supprime', sum(amount_cents), count(*) from payments_archive having count(*) > 0;

create or replace view public.admin_platforms with (security_invoker = true) as
select coalesce(nullif(split_part(lower(platform), ' ', 1), ''), 'inconnu') as platform, count(*) as devices
from devices group by 1;

create index if not exists devices_last_seen_idx on public.devices(last_seen_at);
create index if not exists devices_trial_idx on public.devices(trial_ends_at);
create index if not exists payments_created_idx on public.payments(created_at desc);

alter table public.stripe_disputes enable row level security;
alter table public.rate_limits     enable row level security;

grant all on public.stripe_disputes, public.rate_limits to service_role;
grant select on public.admin_stats, public.admin_revenue, public.admin_revenue_platform, public.admin_platforms to service_role;
revoke all on public.stripe_disputes, public.rate_limits, public.admin_stats, public.admin_revenue,
  public.admin_revenue_platform, public.admin_platforms from anon, authenticated;

revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
revoke all on function public.redeem_and_grant(text, text) from public, anon, authenticated;
grant execute on function public.redeem_and_grant(text, text) to service_role;
