-- Secrets du serveur dans Supabase Vault (chiffres dans la base).
-- Permet de configurer la cle de signature des licences et ADMIN_EMAIL sans
-- le role Administrateur du tableau de bord. Seul service_role (les Edge
-- Functions) peut lire, et seulement les 3 noms prevus. Aucune donnee
-- existante n'est modifiee.
create or replace function public.server_secret(p_name text)
returns text
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  v text;
begin
  if p_name not in ('LICENSE_ED25519_PRIVATE_KEY', 'LICENSE_ED25519_PUBLIC_KEY', 'ADMIN_EMAIL') then
    raise exception 'secret_not_allowed';
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    return null;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
    into v using p_name;
  return v;
end;
$$;

revoke all on function public.server_secret(text) from public, anon, authenticated;
grant execute on function public.server_secret(text) to service_role;
