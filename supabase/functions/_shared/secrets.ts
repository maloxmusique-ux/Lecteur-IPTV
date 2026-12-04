// Secrets du serveur : variables d'environnement des Edge Functions, sinon
// Supabase Vault (chiffre dans la base), lu par la fonction SQL
// server_secret, reservee a service_role. Vault permet de configurer le
// projet sans le role Administrateur du tableau de bord. La valeur n'est
// jamais journalisee ni renvoyee au client.

const ALLOWED = new Set([
  "LICENSE_ED25519_PRIVATE_KEY",
  "LICENSE_ED25519_PUBLIC_KEY",
  "ADMIN_EMAIL",
]);
const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { value: string; at: number }>();

/** Lecture dans Vault (remplacable dans les tests). */
export let vaultReader = async (name: string): Promise<string> => {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) return "";
  const res = await fetch(`${url}/rest/v1/rpc/server_secret`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ p_name: name }),
  });
  if (!res.ok) throw new Error("vault_unavailable");
  const v = await res.json();
  return typeof v === "string" ? v : "";
};

export function setVaultReaderForTests(f: (name: string) => Promise<string>) {
  vaultReader = f;
  cache.clear();
}

/** Valeur du secret : environnement d'abord, puis Vault. Vide si absent. */
export async function serverSecret(name: string): Promise<string> {
  if (!ALLOWED.has(name)) throw new Error("secret_not_allowed");
  const env = Deno.env.get(name)?.trim() ?? "";
  if (env) return env;
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = (await vaultReader(name)).trim();
  cache.set(name, { value, at: Date.now() });
  return value;
}
