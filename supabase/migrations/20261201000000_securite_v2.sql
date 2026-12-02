-- Canalix V2 : securite des licences, des codes et des paiements.
-- Rejouable sans risque (if not exists / or replace). Aucune donnee supprimee.

-- Fin reelle de la periode payee (renouvellement Stripe non encore paye).
alter table public.licenses add column if not exists paid_through timestamptz;

-- Evenements Stripe deja traites : un evenement recu deux fois n'agit qu'une fois.
create table if not exists public.stripe_events (
  id          text primary key,
  type        text not null,
  created_at  timestamptz not null default now()
);

-- Portail : tentatives de connexion (adresse IP hachee) et journal des actions.
create table if not exists public.admin_attempts (
  id          bigserial primary key,
  ip_hash     text not null,
  ok          boolean not null,
  created_at  timestamptz not null default now()
);
create index if not exists admin_attempts_ip_idx on public.admin_attempts(ip_hash, created_at desc);

create table if not exists public.admin_audit (
  id          bigserial primary key,
  action      text not null,
  target      text,
  detail      jsonb,
  ip_hash     text,
  created_at  timestamptz not null default now()
);
create index if not exists admin_audit_created_idx on public.admin_audit(created_at desc);

-- Anti-abus de l'essai gratuit :
--  * appareils crees par adresse IP (hachee, gardee 48 h) ;
--  * empreinte des identifiants deja vus, gardee meme apres « Supprimer mes
--    donnees » (une empreinte d'identifiant aleatoire, rien d'autre), pour
--    qu'un meme appareil ne recommence pas son essai.
create table if not exists public.device_creations (
  id          bigserial primary key,
  ip_hash     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists device_creations_ip_idx on public.device_creations(ip_hash, created_at desc);

create table if not exists public.trial_history (
  id_hash        text primary key,
  trial_ends_at  timestamptz not null,
  created_at     timestamptz not null default now()
);

-- Achats App Store et Google Play verifies par le serveur.
-- Un achat ne debloque qu'un appareil a la fois (transfert possible).
create table if not exists public.store_purchases (
  id           text primary key,            -- apple:<originalTransactionId> ou google:<empreinte du jeton>
  store        text not null,               -- apple, google
  product_id   text not null,
  plan         text not null,
  mac          text references public.devices(mac) on delete set null,
  expires_at   timestamptz,                 -- null = a vie
  revoked      boolean not null default false,  -- rembourse ou retire par la boutique
  auto_renew   boolean,
  environment  text,                        -- Production, Sandbox
  token        text,                        -- jeton Google (pour relire l'achat)
  transfers    integer not null default 0,     -- changements d'appareil depuis transferred_at
  transferred_at timestamptz,
  updated_at   timestamptz not null default now()
);
create index if not exists store_purchases_mac_idx on public.store_purchases(mac);

-- Personne ne lit ces tables avec la cle publique de l'app.
alter table public.stripe_events    enable row level security;
alter table public.admin_attempts   enable row level security;
alter table public.admin_audit      enable row level security;
alter table public.device_creations enable row level security;
alter table public.trial_history    enable row level security;
alter table public.store_purchases  enable row level security;

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- Code cadeau consomme en une seule operation : impossible de depasser le
-- nombre d'utilisations, meme avec des demandes simultanees.
-- Renvoie la duree offerte (0 = a vie). Erreurs : invalid_code,
-- already_redeemed, used.
create or replace function public.redeem_code(p_code text, p_mac text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_months integer;
begin
  if not exists (select 1 from promo_codes where code = p_code and not disabled) then
    raise exception 'invalid_code' using errcode = 'P0001';
  end if;
  begin
    insert into redemptions(code, mac) values (p_code, p_mac);
  exception when unique_violation then
    raise exception 'already_redeemed' using errcode = 'P0001';
  end;
  update promo_codes
     set uses = uses + 1
   where code = p_code and not disabled and uses < max_uses
  returning months into v_months;
  if v_months is null then
    raise exception 'used' using errcode = 'P0001';
  end if;
  return v_months;
end;
$$;

revoke all on function public.redeem_code(text, text) from public, anon, authenticated;
grant execute on function public.redeem_code(text, text) to service_role;
