-- Canalix V3.2 : activation et transfert atomiques par le portail, controle
-- des clones (reseaux par appareil), suspension levee par l'administrateur.
-- Rejouable (if not exists / or replace). Aucune donnee supprimee ni modifiee.

alter table public.devices add column if not exists suspended_at timestamptz;
alter table public.devices add column if not exists suspend_reason text;

-- Reseaux (empreintes d'adresse IP) vus par appareil. Garde 30 jours.
create table if not exists public.device_networks (
  mac      text not null references public.devices(mac) on delete cascade,
  ip_hash  text not null,
  seen_at  timestamptz not null default now(),
  primary key (mac, ip_hash)
);
create index if not exists device_networks_seen_idx on public.device_networks(seen_at);

-- Note le reseau d'un appareil et le suspend si son secret semble copie :
-- une tele (tizen, webos : secret dans un stockage non chiffre) ne change
-- pas de reseau plusieurs fois par jour. Renvoie vrai si l'appareil est
-- suspendu. Les autres plateformes sont seulement comptees (portail).
create or replace function public.note_device_network(p_mac text, p_ip_hash text, p_max_tv integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_platform text;
  v_suspended timestamptz;
  v_count integer;
begin
  select lower(coalesce(platform, '')), suspended_at into v_platform, v_suspended
  from devices where mac = p_mac for update;
  if not found then
    raise exception 'unknown_device' using errcode = 'P0001';
  end if;
  insert into device_networks(mac, ip_hash, seen_at) values (p_mac, p_ip_hash, now())
  on conflict (mac, ip_hash) do update set seen_at = now();
  if v_suspended is not null then
    return true;
  end if;
  if split_part(v_platform, ' ', 1) in ('tizen', 'webos') then
    select count(*) into v_count from device_networks
    where mac = p_mac and seen_at > now() - interval '24 hours';
    if v_count > p_max_tv then
      update devices set suspended_at = now(), suspend_reason = 'networks' where mac = p_mac;
      insert into admin_audit(action, target, detail)
      values ('suspend', p_mac, jsonb_build_object('reason', 'networks', 'networks_24h', v_count));
      return true;
    end if;
  end if;
  if random() < 0.01 then
    delete from device_networks where seen_at < now() - interval '30 days';
  end if;
  return false;
end;
$$;

-- Levee de la suspension (portail).
create or replace function public.admin_unsuspend(p_mac text, p_ip_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update devices set suspended_at = null, suspend_reason = null where mac = p_mac;
  if not found then
    raise exception 'unknown_device' using errcode = 'P0001';
  end if;
  -- Repart de zero : seuls les reseaux vus apres la levee comptent.
  delete from device_networks where mac = p_mac;
  insert into admin_audit(action, target, detail, ip_hash) values ('unsuspend', p_mac, '{}'::jsonb, p_ip_hash);
end;
$$;

-- Activation manuelle par le portail, en une transaction :
-- verrous sur l'appareil puis la licence ; jamais de remplacement d'un
-- acces payant actif (Stripe, App Store, Google Play, renouvelable ou non)
-- ni d'un acces a vie ; une duree offerte s'ajoute a l'acces offert en
-- cours ; journal ecrit dans la meme transaction (donc seulement si
-- l'activation est enregistree). Erreurs : unknown_device, bad_duration,
-- already_subscribed, already_lifetime.
create or replace function public.admin_grant(p_mac text, p_months integer, p_note text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lic    licenses%rowtype;
  v_active boolean := false;
  v_base   timestamptz;
  v_exp    timestamptz;
  v_plan   text;
begin
  if p_months not in (0, 1, 3, 6, 12) then
    raise exception 'bad_duration' using errcode = 'P0001';
  end if;
  perform 1 from devices where mac = p_mac for update;
  if not found then
    raise exception 'unknown_device' using errcode = 'P0001';
  end if;
  select * into v_lic from licenses where mac = p_mac for update;
  if found then
    v_active := v_lic.status <> 'expired' and (v_lic.expires_at is null or v_lic.expires_at > now());
    if v_active and v_lic.plan = 'lifetime' then
      raise exception 'already_lifetime' using errcode = 'P0001';
    end if;
    if v_active and v_lic.source <> 'gift' then
      raise exception 'already_subscribed' using errcode = 'P0001';
    end if;
  end if;
  if p_months > 0 then
    v_base := case when v_active and v_lic.expires_at is not null then v_lic.expires_at else now() end;
    v_exp := v_base + make_interval(months => p_months);
  end if;
  v_plan := case p_months when 0 then 'lifetime' when 1 then 'monthly' when 3 then 'quarterly'
                          when 6 then 'semiannual' else 'yearly' end;
  insert into licenses(mac, plan, status, expires_at, auto_renew, source, stripe_subscription_id, note, updated_at)
  values (p_mac, v_plan, 'active', v_exp, false, 'gift', null, left(p_note, 200), now())
  on conflict (mac) do update set
    plan = excluded.plan, status = 'active', expires_at = excluded.expires_at,
    auto_renew = false, source = 'gift', stripe_subscription_id = null,
    note = excluded.note, updated_at = now();
  insert into admin_audit(action, target, detail, ip_hash)
  values ('grant', p_mac, jsonb_build_object('months', p_months, 'note', left(p_note, 200), 'expires_at', v_exp), p_ip_hash);
  return jsonb_build_object('plan', v_plan, 'expires_at', v_exp);
end;
$$;

-- Transfert d'une licence (Stripe ou offerte) d'un appareil a un autre, en
-- une transaction. Verrous dans un ordre fixe (pas d'interblocage entre deux
-- transferts croises). Erreurs : unknown_device, no_license, store_purchase,
-- target_active, same_device.
create or replace function public.admin_transfer(p_from text, p_to text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lic licenses%rowtype;
  v_dst licenses%rowtype;
  v_n   integer;
begin
  if p_from = p_to then
    raise exception 'same_device' using errcode = 'P0001';
  end if;
  select count(*) into v_n from (
    select mac from devices where mac in (p_from, p_to) order by mac for update
  ) d;
  if v_n < 2 then
    raise exception 'unknown_device' using errcode = 'P0001';
  end if;
  select * into v_lic from licenses where mac = p_from for update;
  if not found then
    raise exception 'no_license' using errcode = 'P0001';
  end if;
  if v_lic.source in ('apple', 'google') then
    raise exception 'store_purchase' using errcode = 'P0001';
  end if;
  select * into v_dst from licenses where mac = p_to for update;
  if found then
    if v_dst.status <> 'expired' and (v_dst.expires_at is null or v_dst.expires_at > now()) then
      raise exception 'target_active' using errcode = 'P0001';
    end if;
    delete from licenses where mac = p_to;
  end if;
  update licenses set mac = p_to, note = 'Transfere depuis ' || p_from, updated_at = now() where mac = p_from;
  insert into admin_audit(action, target, detail, ip_hash) values
    ('transfer', p_to, jsonb_build_object('from', p_from, 'plan', v_lic.plan, 'source', v_lic.source), p_ip_hash),
    ('transfer', p_from, jsonb_build_object('to', p_to), p_ip_hash);
  return jsonb_build_object('plan', v_lic.plan, 'source', v_lic.source,
                            'stripe_subscription_id', v_lic.stripe_subscription_id);
end;
$$;

-- Codes cadeaux : meme regle que le portail, un acces payant actif n'est
-- jamais remplace (meme s'il ne se renouvelle plus). Le reste est inchange.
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
    if v_active and v_lic.plan = 'lifetime' then
      raise exception 'already_lifetime' using errcode = 'P0001';
    end if;
    if v_active and v_lic.source <> 'gift' then
      raise exception 'already_subscribed' using errcode = 'P0001';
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

-- Liste des appareils du portail (remplace la vue dashboard, gardee pour
-- compatibilite) : ajoute la suspension et le nombre de reseaux en 24 h.
create or replace view public.admin_devices with (security_invoker = true) as
select d.mac, d.platform, d.created_at as installed_at, d.trial_ends_at, d.last_seen_at,
       d.suspended_at, d.suspend_reason,
       (select count(*) from public.device_networks n
         where n.mac = d.mac and n.seen_at > now() - interval '24 hours')::int as networks_24h,
       l.plan, l.status, l.expires_at, l.auto_renew, l.source, l.note,
       (select coalesce(sum(p.amount_cents), 0) / 100.0 from public.payments p where p.mac = d.mac) as total_paid
from public.devices d left join public.licenses l on l.mac = d.mac;

grant select on public.admin_devices to service_role;
revoke all on public.admin_devices from anon, authenticated;

alter table public.device_networks enable row level security;
grant all on public.device_networks to service_role;
revoke all on public.device_networks from anon, authenticated;

revoke all on function public.note_device_network(text, text, integer) from public, anon, authenticated;
grant execute on function public.note_device_network(text, text, integer) to service_role;
revoke all on function public.admin_unsuspend(text, text) from public, anon, authenticated;
grant execute on function public.admin_unsuspend(text, text) to service_role;
revoke all on function public.admin_grant(text, integer, text, text) from public, anon, authenticated;
grant execute on function public.admin_grant(text, integer, text, text) to service_role;
revoke all on function public.admin_transfer(text, text, text) from public, anon, authenticated;
grant execute on function public.admin_transfer(text, text, text) to service_role;
revoke all on function public.redeem_and_grant(text, text) from public, anon, authenticated;
grant execute on function public.redeem_and_grant(text, text) to service_role;
