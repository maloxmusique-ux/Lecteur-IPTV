// Fichier genere par supabase/bundle/build.py a partir de supabase/functions/admin.
// Ne pas modifier a la main : modifier les sources puis relancer le script.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

// ---- _shared/common.ts ----
// Outils partages par les fonctions de licence.


// Stripe refuse une cle vide au demarrage : valeur de remplacement tant
// que STRIPE_SECRET_KEY n'est pas configuree (les paiements echouent alors).
export const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "sk_test_not_configured", {
  httpClient: Stripe.createFetchHttpClient(),
});
export const cryptoProvider = Stripe.createSubtleCryptoProvider();

export const db = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

export const PLANS: Record<string, { months: number }> = {
  monthly: { months: 1 },
  quarterly: { months: 3 },
  semiannual: { months: 6 },
  yearly: { months: 12 },
  lifetime: { months: 0 },
};

/** Prix Stripe conforme au forfait ? Null si oui, sinon la raison.
 *  Le prix facture doit etre exactement celui affiche (devise CAD, montant,
 *  paiement unique pour l'acces a vie, periode pour les abonnements). */
export function priceProblem(
  plan: string,
  pr: { currency: string; unit_amount: number | null; active?: boolean; recurring?: { interval: string; interval_count: number } | null },
): string | null {
  const months = PLANS[plan]?.months;
  if (months === undefined) return `${plan}: forfait inconnu`;
  if (pr.active === false) return `${plan}: prix Stripe archive`;
  if (pr.currency !== "cad") return `${plan}: devise ${pr.currency} au lieu de cad`;
  if (pr.unit_amount !== PLAN_CENTS[plan]) return `${plan}: ${pr.unit_amount} au lieu de ${PLAN_CENTS[plan]}`;
  const recurring = months > 0;
  if (recurring !== !!pr.recurring) return `${plan}: type de prix incorrect`;
  if (recurring) {
    const r = pr.recurring!;
    const m = r.interval === "year" ? r.interval_count * 12 : r.interval === "month" ? r.interval_count : -1;
    if (m !== months) return `${plan}: periode ${r.interval_count} ${r.interval} au lieu de ${months} mois`;
  }
  return null;
}

/** iPhone et iPad : l'essai de 7 jours est l'offre de lancement de l'App
 *  Store (sur les abonnements), pas un essai du serveur (sinon 14 jours). */
export function serverTrial(platform: string): boolean {
  return !/^ios\b/i.test(String(platform ?? "").trim());
}

/** Un remboursement ou une contestation retire-t-il l'acces actuel ?
 *  Un acces a vie (199 $) n'est retire que si c'est le paiement a vie
 *  lui-meme qui est rembourse ou conteste, jamais pour un ancien paiement
 *  mensuel. Paiement introuvable sur un acces a vie : a examiner par
 *  l'administrateur (journal), pas de retrait automatique. */
export function chargeRevokes(licensePlan: string | null | undefined, paymentPlan: string | null | undefined): "revoke" | "keep" | "review" {
  if (licensePlan !== "lifetime") return "revoke";
  if (paymentPlan === "lifetime") return "revoke";
  return paymentPlan ? "keep" : "review";
}

/** Prix annonces dans l'app (cents, dollars canadiens). Ne pas modifier
 *  sans changer aussi lib/config/brand.dart (Plan) et les boutiques. */
export const PLAN_CENTS: Record<string, number> = {
  monthly: 299, quarterly: 799, semiannual: 1299, yearly: 1999, lifetime: 19900, // 199,00 $ CA (V3.2) ; les acces a vie deja vendus restent a vie
};

/** Identifiant Stripe du prix d'un forfait (variables STRIPE_PRICE_MONTHLY...). */
export function priceFor(plan: string): string | undefined {
  return Deno.env.get(`STRIPE_PRICE_${plan.toUpperCase()}`) ?? undefined;
}

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

/** Fin de periode d'un abonnement (compatible anciennes et nouvelles API). */
export function periodStart(sub: Stripe.Subscription): string | null {
  // deno-lint-ignore no-explicit-any
  const s = sub as any;
  const start = s.current_period_start ?? s.items?.data?.[0]?.current_period_start;
  return start ? new Date(start * 1000).toISOString() : null;
}

/** Fin d'acces d'un abonnement en retard de paiement : 3 jours apres la fin
 *  de la periode payee. Sans date payee connue, la periode impayee commence
 *  a current_period_start (= fin de la derniere periode payee) : la grace ne
 *  se recalcule donc pas a chaque relance de Stripe. */
export function graceEnd(paidThrough: string | null, unpaidStart: string | null, now = Date.now()): string {
  const base = paidThrough ? new Date(paidThrough).getTime()
    : unpaidStart ? new Date(unpaidStart).getTime()
    : now;
  return new Date(base + GRACE_DAYS * 86400000).toISOString();
}

export function periodEnd(sub: Stripe.Subscription): string | null {
  // deno-lint-ignore no-explicit-any
  const s = sub as any;
  const end = s.current_period_end ?? s.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000).toISOString() : null;
}

/** Erreur de base de donnees : on la remonte (Stripe reessaiera). */
// deno-lint-ignore no-explicit-any
export function must<T extends { error: any }>(r: T): T {
  if (r.error) throw r.error;
  return r;
}

/** Jours de grace quand un renouvellement par carte echoue. */
export const GRACE_DAYS = 3;

/** Enregistre l'etat d'un abonnement Stripe dans la table licenses.
 *  Un abonnement en retard de paiement (past_due) ne garde l'acces que
 *  jusqu'a la fin de la periode payee + 3 jours. Un acces a vie ou offert
 *  n'est jamais ecrase par un evenement d'abonnement. */
// deno-lint-ignore no-explicit-any
type LicenseRow = Record<string, any>;

/**
 * Nouvelle ligne de licence pour cet etat d'abonnement Stripe, ou null s'il
 * ne doit rien changer. Fonction pure (testee) ; le webhook relit toujours
 * l'abonnement chez Stripe, donc l'ordre d'arrivee des evenements ne compte pas.
 * Regles :
 *  * un acces a vie ou un achat App Store / Google Play actif n'est jamais remplace ;
 *  * un autre abonnement que celui de la licence ne la touche pas ;
 *  * un abonnement termine ne touche jamais une licence qui n'est pas la sienne
 *    (ex. ancien abonnement arrete apres un changement de forfait) ;
 *  * en retard de paiement : 3 jours apres la fin de la periode payee.
 */
export function decideSubscription(sub: Stripe.Subscription, device: string, cur: LicenseRow | null, now = Date.now()): LicenseRow | null {
  const alive = ["active", "trialing", "past_due"].includes(sub.status);
  if (cur) {
    const curActive = cur.status !== "expired" && (cur.expires_at === null || new Date(cur.expires_at).getTime() > now);
    if (curActive && cur.plan === "lifetime") return null;
    if (curActive && (cur.source === "apple" || cur.source === "google")) return null;
    if (cur.stripe_subscription_id && cur.stripe_subscription_id !== sub.id) return null;
    if (!alive && cur.stripe_subscription_id !== sub.id) return null;
  } else if (!alive) {
    return null; // rien a retirer
  }
  const plan = sub.metadata?.plan ?? "monthly";
  let expires = periodEnd(sub);
  if (sub.status === "past_due") {
    const limit = graceEnd(cur?.paid_through ?? null, periodStart(sub), now);
    if (!expires || limit < expires) expires = limit;
  }
  return {
    mac: device,
    plan,
    status: alive ? (sub.cancel_at_period_end ? "canceled" : "active") : "expired",
    expires_at: alive ? expires : (expires ?? new Date(now).toISOString()),
    paid_through: sub.status === "past_due" ? (cur?.paid_through ?? periodStart(sub)) : periodEnd(sub),
    auto_renew: alive && !sub.cancel_at_period_end,
    source: "stripe",
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    updated_at: new Date(now).toISOString(),
  };
}

export async function saveSubscription(sub: Stripe.Subscription, mac?: string) {
  // La licence qui porte deja cet abonnement fait foi (transfert par le
  // portail : les metadonnees Stripe peuvent encore viser l'ancien appareil).
  const { data: owner } = must(await db.from("licenses").select("mac").eq("stripe_subscription_id", sub.id).maybeSingle());
  const device = owner?.mac ?? mac ?? sub.metadata?.mac;
  if (!device) return;
  const { data: cur } = must(await db.from("licenses").select("*").eq("mac", device).maybeSingle());
  const row = decideSubscription(sub, device, cur);
  if (row) must(await db.from("licenses").upsert(row));
}

/** Forfait correspondant a une duree offerte. */
export function planForMonths(months: number): string {
  return months === 0 ? "lifetime" : months === 1 ? "monthly" : months === 3 ? "quarterly"
    : months === 6 ? "semiannual" : months === 12 ? "yearly" : "monthly";
}

// Les acces offerts (codes, portail) sont donnes par les fonctions SQL
// redeem_and_grant et admin_grant : une transaction avec verrous.

// ---- _shared/secrets.ts ----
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

// ---- _shared/security.ts ----
// Outils de securite partages : empreintes, signature des licences,
// jetons de session du portail, code a usage unique (TOTP).

/** Cle maitresse du serveur : la cle service_role, que seul le serveur
 *  connait. Toutes les autres cles en sont derivees (rien a configurer). */
function masterKey(): Uint8Array<ArrayBuffer> {
  const k = Deno.env.get("LICENSE_SIGNING_SECRET") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (k.length < 16) throw new Error("server key missing");
  return new Uint8Array(new TextEncoder().encode(k));
}

async function hkdf(info: string, length = 32): Promise<Uint8Array<ArrayBuffer>> {
  const base = await crypto.subtle.importKey("raw", masterKey(), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("canalix"), info: new TextEncoder().encode(info) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export async function sha256hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Adresse IP de la requete, hachee avec une cle du serveur (jamais en clair). */
/** Adresse IP reelle : en-tetes poses par l'infrastructure d'abord. Le 1er
 *  element de x-forwarded-for est fixe par le client (falsifiable) : on prend
 *  le dernier, ajoute par le proxy le plus proche. */
export function clientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const real = req.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const xff = (req.headers.get("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : "unknown";
}

export async function ipHash(req: Request): Promise<string> {
  const ip = clientIp(req);
  const key = await crypto.subtle.importKey("raw", await hkdf("ip-hash"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip)));
  return b64url(sig).slice(0, 32);
}

// ------------------------------------------------------------ Licences signees

let signingKey: Promise<{ priv: CryptoKey; pub: string; kid: string }> | null = null;

/** Identifiant court d'une cle publique (8 caracteres) : permet aux apps de
 *  choisir la bonne cle pendant une rotation. */
export async function keyId(pub: string): Promise<string> {
  return (await sha256hex(`canalix-key:${pub}`)).slice(0, 8);
}

/** Cle Ed25519 de signature des licences : LICENSE_ED25519_PRIVATE_KEY
 *  (secret des fonctions ou Supabase Vault, voir secrets.ts),
 *  graine de 32 octets en base64url generee par tool/generate_license_keys.sh.
 *  OBLIGATOIRE : il n'y a aucune cle de secours (ni derivee de la cle
 *  service_role). Absente ou invalide : aucune licence n'est signee.
 *  LICENSE_ED25519_PUBLIC_KEY (facultatif) : si present, la cle privee doit
 *  y correspondre, sinon refus (erreur de copie detectee tout de suite).
 *  La cle n'apparait jamais dans les messages d'erreur ni les journaux. */
export class LicenseKeyError extends Error {}

function licenseKey() {
  signingKey ??= (async () => {
    let given = "";
    try {
      given = await serverSecret("LICENSE_ED25519_PRIVATE_KEY");
    } catch {
      throw new LicenseKeyError("license_key_missing");
    }
    if (!given) throw new LicenseKeyError("license_key_missing");
    let seed: Uint8Array<ArrayBuffer>;
    try {
      seed = fromB64url(given);
    } catch {
      throw new LicenseKeyError("license_key_invalid");
    }
    if (seed.length !== 32) throw new LicenseKeyError("license_key_invalid");
    // Enveloppe PKCS#8 d'une cle Ed25519 brute.
    const prefix = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
    const pkcs8 = new Uint8Array([...prefix, ...seed]);
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    const pub = String(jwk.x);
    const expected = await serverSecret("LICENSE_ED25519_PUBLIC_KEY").catch(() => "");
    if (expected && expected !== pub) throw new LicenseKeyError("license_key_mismatch");
    return { priv, pub, kid: await keyId(pub) };
  })().catch((e) => {
    signingKey = null; // nouvel essai au prochain appel (secret corrige)
    throw e;
  });
  return signingKey;
}

/** Cle publique (base64url) a inscrire dans l'app pour verifier les licences. */
export async function licensePublicKey(): Promise<string> {
  return (await licenseKey()).pub;
}

export async function licenseKeyId(): Promise<string> {
  return (await licenseKey()).kid;
}

/** Licence signee : l'app la verifie et la garde hors ligne un temps limite. */
export async function signLicense(payload: Record<string, unknown>): Promise<string> {
  const { priv, kid } = await licenseKey();
  const body = b64url(new TextEncoder().encode(JSON.stringify({ ...payload, k: kid })));
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", priv, new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

// ------------------------------------------------------- Sessions du portail

async function hmacKey(info: string) {
  return crypto.subtle.importKey("raw", await hkdf(info), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** (Ancien portail web, retire en V3.2 : plus appele par la fonction admin,
 *  garde pour les tests de non-regression.) Jeton de session (12 h) :
 *  changer ADMIN_PASSWORD deconnecte toutes les sessions. */
export async function newSession(passHash: string, hours = 12): Promise<string> {
  const exp = Date.now() + hours * 3600_000;
  const body = b64url(new TextEncoder().encode(JSON.stringify({ exp, iat: Date.now(), ph: passHash.slice(0, 16) })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey("admin-session"), new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

/** [revokedBefore] : sessions ouvertes avant cette heure refusees (deconnexion). */
export async function checkSession(token: string, passHash: string, revokedBefore = 0): Promise<boolean> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey("admin-session"), fromB64url(sig), new TextEncoder().encode(body));
    if (!ok) return false;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof p.exp === "number" && p.exp > Date.now() && p.ph === passHash.slice(0, 16) &&
      typeof p.iat === "number" && p.iat > revokedBefore;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------- TOTP

function base32Decode(s: string): Uint8Array<ArrayBuffer> {
  const alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | alpha.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** Code a 6 chiffres d'une application d'authentification (RFC 6238). */
export async function totpOk(secret: string, code: string, now = Date.now()): Promise<boolean> {
  return (await totpStep(secret, code, now)) !== null;
}

/** Pas de temps (30 s) du code s'il est valide, sinon null : sert a refuser
 *  un code deja utilise. */
export async function totpStep(secret: string, code: string, now = Date.now()): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const key = await crypto.subtle.importKey("raw", base32Decode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  for (const drift of [-1, 0, 1]) {
    const counter = Math.floor(now / 30000) + drift;
    const msg = new Uint8Array(8);
    let c = counter;
    for (let i = 7; i >= 0; i--) {
      msg[i] = c & 0xff;
      c = Math.floor(c / 256);
    }
    const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
    const o = h[h.length - 1] & 0xf;
    const n = ((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1_000_000;
    if (String(n).padStart(6, "0") === code) return counter;
  }
  return null;
}

// ---- _shared/ratelimit.ts ----
// Limites de requetes. Regle V3.2 : une erreur de la base n'est JAMAIS une
// autorisation. Seule la reponse `true` de hit_rate_limit laisse passer.

export type LimitResult = "ok" | "limited" | "unavailable";

/** Appel RPC minimal (le client Supabase, ou un faux dans les tests). */
export type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;

export interface Limit {
  key: string;
  limit: number;
  windowSeconds: number;
}

/** Verifie toutes les limites, dans l'ordre. "unavailable" des qu'une
 *  verification echoue (erreur SQL, exception reseau, reponse inattendue) :
 *  l'appelant refuse alors la requete avec 503. */
export async function checkLimits(rpc: Rpc, limits: Limit[]): Promise<LimitResult> {
  for (const l of limits) {
    let res: { data: unknown; error: { message?: string } | null };
    try {
      res = await rpc("hit_rate_limit", { p_key: l.key, p_limit: l.limit, p_window_seconds: l.windowSeconds });
    } catch (_) {
      logUnavailable("exception");
      return "unavailable";
    }
    if (res.error) {
      logUnavailable("erreur SQL");
      return "unavailable";
    }
    if (res.data === false) return "limited";
    if (res.data !== true) {
      logUnavailable("reponse inattendue");
      return "unavailable";
    }
  }
  return "ok";
}

// Journal sans cle, adresse ni message d'erreur brut (qui peut contenir
// des details de connexion).
function logUnavailable(kind: string) {
  console.error(`limite de requetes indisponible (${kind}) : requete refusee`);
}

// ---- _shared/admin_auth.ts ----
// Autorisation de l'administrateur unique (V3.2).
//
// Chaque appel du tableau de bord porte le jeton de session Supabase Auth de
// l'administrateur (en-tete Authorization: Bearer). Le serveur :
//  1. fait valider le jeton par Supabase Auth (signature, expiration,
//     compte existant) : getUser ;
//  2. verifie que le jeton appartient bien a ce compte et a ete obtenu avec
//     le TOTP (aal2) ;
//  3. demande a la base (admin_authorize) si cet UUID est l'administrateur
//     enregistre, courriel verifie, TOTP verifie, session encore ouverte et
//     non revoquee.
// Une erreur a n'importe quelle etape = refus (jamais d'acces par defaut).
// Un courriel ecrit dans un profil n'est jamais une preuve : seul l'UUID
// enregistre dans admin_identity compte.

export interface AuthUser {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
}
export interface Claims {
  sub: string;
  session_id: string;
  aal: string;
  iat: number;
  exp: number;
}
export interface AuthDeps {
  getUser(jwt: string): Promise<AuthUser | null>;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}
export type AuthResult =
  | { ok: true; user: AuthUser; claims: Claims }
  | { ok: false; reason: string; user?: AuthUser; claims?: Claims };

/** Lit les champs du jeton SANS le croire : sa validite est verifiee par
 *  Supabase Auth (getUser) avant tout usage. */
export function jwtClaims(jwt: string): Claims | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const b = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const c = JSON.parse(atob(b + "=".repeat((4 - (b.length % 4)) % 4)));
    if (typeof c.sub !== "string" || typeof c.session_id !== "string" || typeof c.iat !== "number") return null;
    return { sub: c.sub, session_id: c.session_id, aal: String(c.aal ?? ""), iat: c.iat, exp: Number(c.exp ?? 0) };
  } catch (_) {
    return null;
  }
}

export function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

/** Identite seule (jeton valide), sans exiger d'etre l'administrateur. */
export async function identify(deps: AuthDeps, jwt: string): Promise<AuthResult> {
  if (!jwt) return { ok: false, reason: "no_token" };
  const claims = jwtClaims(jwt);
  if (!claims) return { ok: false, reason: "bad_token" };
  let user: AuthUser | null;
  try {
    user = await deps.getUser(jwt);
  } catch (_) {
    return { ok: false, reason: "unavailable" };
  }
  if (!user) return { ok: false, reason: "bad_token" };
  if (user.id !== claims.sub) return { ok: false, reason: "bad_token" };
  if (claims.exp && claims.exp * 1000 < Date.now()) return { ok: false, reason: "bad_token" };
  return { ok: true, user, claims };
}

export async function authorize(deps: AuthDeps, jwt: string): Promise<AuthResult> {
  const who = await identify(deps, jwt);
  if (!who.ok) return who;
  const { user, claims } = who;
  if (!user.email_confirmed_at) return { ok: false, reason: "email_not_verified", user, claims };
  if (claims.aal !== "aal2") return { ok: false, reason: "mfa_required", user, claims };
  let res: { data: unknown; error: { message?: string } | null };
  try {
    res = await deps.rpc("admin_authorize", { p_user_id: user.id, p_session_id: claims.session_id, p_iat: claims.iat });
  } catch (_) {
    return { ok: false, reason: "unavailable", user, claims };
  }
  if (res.error) return { ok: false, reason: "unavailable", user, claims };
  if (res.data !== "ok") return { ok: false, reason: typeof res.data === "string" ? res.data : "unavailable", user, claims };
  return { ok: true, user, claims };
}

/** Code HTTP et message pour un refus (rien qui aide un intrus). */
export function refusal(reason: string): { status: number; error: string } {
  switch (reason) {
    case "unavailable":
      return { status: 503, error: "Service momentanément indisponible. Réessaie plus tard." };
    case "no_token":
    case "bad_token":
    case "session_revoked":
      return { status: 401, error: "session" };
    case "mfa_required":
      return { status: 403, error: "mfa_required" };
    default:
      return { status: 403, error: "Accès refusé." };
  }
}

// ---- admin/index.ts ----
// Administration de Canalix (tableau de bord integre a l'app) : statistiques,
// codes cadeaux, licences, historique et journal des actions.
//
// Securite (V3.2) : un seul administrateur, identifie par l'UUID de son compte
// Supabase Auth (table admin_identity), avec courriel verifie et TOTP (aal2).
// Chaque appel est verifie ici, cote serveur (voir _shared/admin_auth.ts) :
// masquer un bouton dans l'app n'est jamais une protection. Aucun mot de
// passe partage, aucune cle secrete dans l'app.





const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
// Sans 0/O, 1/I/L : faciles a dicter et a taper avec une telecommande.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const DURATIONS = [0, 1, 3, 6, 12];
const REFUSED_PER_IP = 10;
const REFUSED_GLOBAL = 50;
const WINDOW_MS = 15 * 60_000;

function newCode(): string {
  // Tirage sans biais (on rejette les octets >= 248 = 8 x 31).
  let out = "";
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return `CANALIX${out}`;
}

/** Affichage lisible : CANALIX-ABCD-EFGH. */
function pretty(code: string): string {
  return `${code.slice(0, 7)}-${code.slice(7, 11)}-${code.slice(11)}`;
}

/** Pagination : page (0...), taille 10 a 200 (50 par defaut). */
function paging(body: Record<string, unknown>) {
  const size = Math.min(200, Math.max(10, Math.floor(Number(body.size ?? 50)) || 50));
  const page = Math.max(0, Math.floor(Number(body.page ?? 0)) || 0);
  return { from: page * size, to: page * size + size - 1, page, size };
}

/** Supabase Auth valide le jeton (signature, expiration, compte). */
const deps: AuthDeps = {
  async getUser(jwt) {
    const { data, error } = await db.auth.getUser(jwt);
    if (error) {
      // Jeton refuse par Supabase Auth = pas d'utilisateur ; panne = exception.
      if ((error.status ?? 500) >= 500) throw new Error("auth indisponible");
      return null;
    }
    const u = data.user;
    return u ? { id: u.id, email: u.email ?? null, email_confirmed_at: u.email_confirmed_at ?? null } : null;
  },
  rpc: (f, a) => db.rpc(f, a),
};

/** Courriel prevu pour l'initialisation (secret ADMIN_EMAIL ou Vault, jamais dans l'app). */
async function setupEmail(): Promise<string> {
  try {
    return (await serverSecret("ADMIN_EMAIL")).toLowerCase();
  } catch {
    return "";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type" },
    });
  }
  const ip = await ipHash(req);
  // Limite generale (base, atomique) : par adresse et au total.
  // Base indisponible : 503 explicite, jamais d'acces par defaut.
  const lim = await checkLimits((f, a) => db.rpc(f, a), [
    { key: `adm:ip:${ip}`, limit: 120, windowSeconds: 60 },
    { key: "adm:all", limit: 600, windowSeconds: 60 },
  ]);
  if (lim === "unavailable") {
    return json({ error: "Service momentanément indisponible (contrôle des requêtes). Réessaie plus tard." }, 503);
  }
  if (lim === "limited") return json({ error: "Trop de requêtes, réessaie dans une minute." }, 429);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  const jwt = bearer(req);

  const audit = async (what: string, target: string | null, detail: Record<string, unknown> = {}) => {
    await db.from("admin_audit").insert({ action: what, target, detail, ip_hash: ip });
  };

  /** Trop de refus recents depuis cette adresse (ou au total) ? */
  const tooManyRefusals = async () => {
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const { count: mine } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).eq("ok", false).gte("created_at", since));
    const { count: all } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ok", false).gte("created_at", since));
    return (mine ?? 0) >= REFUSED_PER_IP || (all ?? 0) >= REFUSED_GLOBAL;
  };
  const refuse = async (reason: string) => {
    const r = refusal(reason);
    if (reason !== "unavailable") {
      await db.from("admin_attempts").insert({ ip_hash: ip, ok: false });
      await audit("admin_refused", null, { reason, action });
      await new Promise((res) => setTimeout(res, 600));
    }
    return json({ error: r.error }, r.status);
  };

  try {
    if (await tooManyRefusals()) return json({ error: "Trop d'essais refusés. Réessaie dans 15 minutes." }, 429);

    // ------------------------------------------- Initialisation unique
    if (action === "initialize") {
      const who = await identify(deps, jwt);
      if (!who.ok) return await refuse(who.reason);
      const expected = await setupEmail();
      if (!expected) return json({ error: "Le secret ADMIN_EMAIL n'est pas configuré sur le serveur." }, 503);
      if ((who.user.email ?? "").toLowerCase() !== expected) return await refuse("not_admin");
      const { data, error } = await db.rpc("admin_initialize", {
        p_user_id: who.user.id, p_email: expected, p_session_id: who.claims.session_id, p_ip_hash: ip,
      });
      if (error) {
        const m = error.message ?? "";
        if (m.includes("already_initialized")) {
          await audit("admin_init_refused", null, { reason: "already_initialized" });
          return json({ error: "L'administrateur est déjà initialisé. Cette opération est verrouillée." }, 409);
        }
        if (m.includes("email_not_verified")) return json({ error: "Vérifie d'abord ton adresse courriel (lien reçu par courriel)." }, 403);
        if (m.includes("mfa")) return json({ error: "mfa_required" }, 403);
        if (m.includes("email_mismatch") || m.includes("unknown_user")) return await refuse("not_admin");
        throw new Error(m);
      }
      must(await db.from("admin_attempts").insert({ ip_hash: ip, ok: true }));
      return json({ ok: true, initialized: (data as { initialized?: boolean })?.initialized === true });
    }

    // ------------------------------- Tout le reste : administrateur seulement
    const auth = await authorize(deps, jwt);
    if (!auth.ok) {
      // Avant l'initialisation, seul le compte prevu (courriel verifie egal au
      // secret ADMIN_EMAIL) apprend qu'il peut initialiser.
      const setup = action === "session" && auth.reason === "not_initialized" && auth.user?.email_confirmed_at
        ? await setupEmail()
        : "";
      if (setup && (auth.user?.email ?? "").toLowerCase() === setup) {
        return json({ admin: false, setup: true, mfa: auth.claims?.aal === "aal2" });
      }
      if (action === "session" && auth.reason === "mfa_required") return json({ error: "mfa_required" }, 403);
      return await refuse(auth.reason);
    }

    switch (action) {
      case "session": {
        // Appele par l'app juste apres la connexion : connexion journalisee.
        must(await db.from("admin_attempts").insert({ ip_hash: ip, ok: true }));
        await audit("login", null, { session: auth.claims.session_id.slice(0, 8) });
        // Menage : 30 jours de tentatives, 2 ans de journal.
        await db.from("admin_attempts").delete().lt("created_at", new Date(Date.now() - 30 * 86400000).toISOString());
        await db.from("admin_audit").delete().lt("created_at", new Date(Date.now() - 730 * 86400000).toISOString());
        return json({ admin: true, email: auth.user.email });
      }

      case "logout": {
        // Deconnecte toutes les sessions administrateur (tous les appareils) :
        // date de revocation + fermeture des sessions chez Supabase Auth.
        must(await db.from("admin_state").upsert({ key: "revoked_before", value: Date.now(), updated_at: new Date().toISOString() }));
        try { await db.auth.admin.signOut(jwt, "global"); } catch (_) { /* la date de revocation suffit */ }
        await audit("logout", null);
        return json({ ok: true });
      }

      case "tech": {
        // Informations techniques : etat de la configuration, sans aucune valeur secrete.
        const has = (k: string) => (Deno.env.get(k) ?? "").length > 0;
        const inVault = async (k: string) => (await serverSecret(k).catch(() => "")).length > 0;
        const [privOk, pubOk, emailOk] = await Promise.all([
          inVault("LICENSE_ED25519_PRIVATE_KEY"), inVault("LICENSE_ED25519_PUBLIC_KEY"), inVault("ADMIN_EMAIL"),
        ]);
        let keyId: string | null = null;
        try { keyId = await licenseKeyId(); } catch (_) { keyId = null; }
        const [att, lastLogin, admin] = await Promise.all([
          db.from("admin_attempts").select("ok, created_at").order("created_at", { ascending: false }).limit(20),
          db.from("admin_audit").select("created_at").eq("action", "login").order("created_at", { ascending: false }).limit(1),
          db.from("admin_identity").select("initialized_at, recovered_at").single(),
        ]);
        for (const x of [att, lastLogin, admin]) must(x);
        return json({
          serverTime: new Date().toISOString(),
          licenseKeyId: keyId,
          secrets: {
            licensePrivateKey: privOk, licensePublicKey: pubOk,
            stripe: has("STRIPE_SECRET_KEY"), stripeWebhook: has("STRIPE_WEBHOOK_SECRET"),
            stripeLifetimePrice: has("STRIPE_PRICE_LIFETIME"), google: has("GOOGLE_SERVICE_ACCOUNT"),
            googleRtdn: has("GOOGLE_RTDN_TOKEN"), adminEmail: emailOk,
          },
          adminInitializedAt: admin.data?.initialized_at ?? null,
          adminRecoveredAt: admin.data?.recovered_at ?? null,
          lastLogin: lastLogin.data?.[0]?.created_at ?? null,
          attempts: att.data ?? [],
        });
      }

      case "store": {
        // Achats App Store et Google Play verifies par le serveur.
        const { from, to, page, size } = paging(body);
        let q = db.from("store_purchases").select("store, product_id, plan, mac, expires_at, revoked, auto_renew, environment, updated_at", { count: "exact" })
          .order("updated_at", { ascending: false }).range(from, to);
        if (body.store === "apple" || body.store === "google") q = q.eq("store", body.store);
        const { data, count } = must(await q);
        return json({ purchases: data ?? [], total: count ?? 0, page, size });
      }

      case "stats": {
        // Calcule par la base (vues admin_*) : rien n'est charge en entier.
        const [st, rev, plat, revPlat, susp] = await Promise.all([
          db.from("admin_stats").select("*").single(),
          db.from("admin_revenue").select("*").single(),
          db.from("admin_platforms").select("*"),
          db.from("admin_revenue_platform").select("*"),
          db.from("devices").select("mac", { count: "exact", head: true }).not("suspended_at", "is", null),
        ]);
        for (const x of [st, rev, plat, revPlat, susp]) must(x);
        const nowIso = new Date().toISOString();
        const storeCount = async (store: string, revoked: boolean) => {
          let q = db.from("store_purchases").select("id", { count: "exact", head: true }).eq("store", store).eq("revoked", revoked);
          if (!revoked) q = q.or(`expires_at.is.null,expires_at.gt.${nowIso}`);
          return must(await q).count ?? 0;
        };
        const [appleActive, googleActive, appleRefunded, googleRefunded] = await Promise.all([
          storeCount("apple", false), storeCount("google", false), storeCount("apple", true), storeCount("google", true),
        ]);
        const n = (v: unknown) => Number(v ?? 0);
        const s0 = st.data!, r0 = rev.data!;
        return json({
          devices: n(s0.devices), devicesActive30d: n(s0.devices_active_30d), trials: n(s0.trials),
          active: n(s0.active), paying: n(s0.paying), gifted: n(s0.gifted), lifetime: n(s0.lifetime),
          renewing: n(s0.renewing), expired: n(s0.expired), codesUsed: n(s0.codes_used),
          disputes: n(s0.disputes), trialsRefused30d: n(s0.trials_refused_30d), suspended: n(susp.count),
          platforms: Object.fromEntries((plat.data ?? []).map((p) => [p.platform, n(p.devices)])),
          revenueByPlatform: Object.fromEntries((revPlat.data ?? []).map((p) => [p.platform, n(p.cents)])),
          revenueMonth: n(r0.month), revenueYear: n(r0.year), revenueTotal: n(r0.total),
          revenueLifetime: n(r0.lifetime), refunds: n(r0.refunds), disputed: n(r0.disputed),
          store: { appleActive, googleActive, appleRefunded, googleRefunded },
        });
      }

      case "payments": {
        const { from, to, page, size } = paging(body);
        const { data, count } = must(await db.from("payments").select("id, mac, plan, amount_cents, currency, created_at", { count: "exact" })
          .order("created_at", { ascending: false }).range(from, to));
        return json({ payments: data ?? [], total: count ?? 0, page, size });
      }

      case "createCodes": {
        const months = Number(body.months);
        if (!DURATIONS.includes(months)) return json({ error: "Durée invalide" }, 400);
        const count = Math.min(50, Math.max(1, Math.floor(Number(body.count ?? 1))));
        const maxUses = Math.min(1000, Math.max(1, Math.floor(Number(body.maxUses ?? 1))));
        const note = String(body.note ?? "").slice(0, 200) || null;
        const rows = Array.from({ length: count }, () => ({ code: newCode(), months, max_uses: maxUses, note }));
        must(await db.from("promo_codes").insert(rows));
        await audit("createCodes", null, { count, months, maxUses, note });
        return json({ codes: rows.map((r) => pretty(r.code)) });
      }

      case "listCodes": {
        const { data } = must(await db.from("promo_codes").select("*").order("created_at", { ascending: false }).limit(300));
        return json({ codes: (data ?? []).map((c) => ({ ...c, pretty: pretty(c.code) })) });
      }

      case "codeUses": {
        const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const { data } = must(await db.from("redemptions").select("*").eq("code", code).order("created_at", { ascending: false }));
        return json({ uses: data ?? [] });
      }

      case "disableCode": {
        const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        must(await db.from("promo_codes").update({ disabled: true }).eq("code", code));
        await audit("disableCode", code);
        return json({ ok: true });
      }

      case "grant": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const { data: d } = must(await db.from("devices").select("mac").eq("mac", mac).maybeSingle());
        if (!d) return json({ error: "Appareil inconnu : ouvre d'abord l'app sur l'appareil, connecté à Internet." }, 404);
        const months = Number(body.months);
        if (!DURATIONS.includes(months)) return json({ error: "Durée invalide" }, 400);
        const note = String(body.note ?? "").slice(0, 200) || "Activé par le portail";
        // Une transaction SQL : verrous, cumul des durees, refus d'un acces
        // payant ou a vie, journal ecrit seulement si l'activation l'est.
        const { error } = await db.rpc("admin_grant", { p_mac: mac, p_months: months, p_note: note, p_ip_hash: ip });
        if (error) {
          const m = error.message ?? "";
          if (m.includes("already_subscribed")) return json({ error: "Cet appareil a un accès payant actif (il n'est jamais remplacé)." }, 409);
          if (m.includes("already_lifetime")) return json({ error: "Cet appareil a déjà un accès à vie." }, 409);
          if (m.includes("unknown_device")) return json({ error: "Appareil inconnu." }, 404);
          if (m.includes("bad_duration")) return json({ error: "Durée invalide" }, 400);
          throw new Error(m);
        }
        return json({ ok: true });
      }

      case "setExpiry": {
        // Changer la date de fin d'un acces offert (prolonger ou raccourcir).
        const mac = String(body.mac ?? "").toUpperCase().trim();
        const date = new Date(String(body.date ?? ""));
        if (!MAC.test(mac) || isNaN(date.getTime())) return json({ error: "Données invalides" }, 400);
        const { data: l } = must(await db.from("licenses").select("source, plan").eq("mac", mac).maybeSingle());
        if (!l || l.source !== "gift") {
          return json({ error: "Seul un accès offert peut changer de date. Un abonnement payant suit son paiement." }, 400);
        }
        must(await db.from("licenses").update({
          expires_at: date.toISOString(), status: date.getTime() > Date.now() ? "active" : "expired",
          plan: l.plan === "lifetime" ? "monthly" : l.plan, updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        await audit("setExpiry", mac, { date: date.toISOString() });
        return json({ ok: true });
      }

      case "revoke": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (!l) return json({ error: "Aucune licence" }, 404);
        if (l.source === "apple" || l.source === "google") {
          return json({
            error: `Achat ${l.source === "apple" ? "App Store" : "Google Play"} : le remboursement et l'arrêt se font chez ${l.source === "apple" ? "Apple" : "Google"}. L'accès s'arrêtera tout seul.`,
          }, 400);
        }
        if (l.stripe_subscription_id) {
          // Arret immediat de l'abonnement Stripe : plus aucun prelevement.
          try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja termine */ }
        }
        must(await db.from("licenses").update({
          status: "expired", auto_renew: false, expires_at: new Date().toISOString(),
          note: String(body.note ?? "").slice(0, 200) || "Retiré par le portail", updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        await audit("revoke", mac, { source: l.source, plan: l.plan });
        return json({ ok: true });
      }

      case "devices": {
        const q = String(body.search ?? "").toUpperCase().replace(/[^0-9A-F:]/g, "").slice(0, 17);
        const filter = String(body.filter ?? "");
        const { from, to, page, size } = paging(body);
        let query = db.from("admin_devices").select("*", { count: "exact" }).order("installed_at", { ascending: false }).range(from, to);
        if (q) query = query.ilike("mac", `%${q}%`);
        if (filter === "gift") query = query.eq("source", "gift");
        if (filter === "paid") query = query.in("source", ["stripe", "apple", "google"]);
        if (filter === "expired") query = query.eq("status", "expired");
        if (filter === "suspended") query = query.not("suspended_at", "is", null);
        const { data, count } = must(await query);
        return json({ devices: data ?? [], total: count ?? 0, page, size });
      }

      case "history": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const [d, l, p, r, s, a] = await Promise.all([
          db.from("devices").select("mac, platform, created_at, last_seen_at, trial_ends_at, suspended_at, suspend_reason").eq("mac", mac).maybeSingle(),
          db.from("licenses").select("plan, status, expires_at, auto_renew, source, note, updated_at, paid_through").eq("mac", mac).maybeSingle(),
          db.from("payments").select("id, plan, amount_cents, currency, created_at").eq("mac", mac).order("created_at", { ascending: false }),
          db.from("redemptions").select("code, created_at").eq("mac", mac),
          db.from("store_purchases").select("store, product_id, plan, expires_at, revoked, auto_renew, environment, updated_at").eq("mac", mac),
          db.from("admin_audit").select("action, detail, created_at").eq("target", mac).order("created_at", { ascending: false }).limit(50),
        ]);
        for (const x of [d, l, p, r, s, a]) must(x);
        return json({
          device: d.data, license: l.data, payments: p.data ?? [], codes: r.data ?? [],
          store: s.data ?? [], actions: a.data ?? [],
        });
      }

      case "transfer": {
        // Client qui remplace son appareil : la licence (Stripe ou offerte)
        // passe de l'ancien identifiant au nouveau. L'ancien perd l'acces.
        const from = String(body.from ?? "").toUpperCase().trim();
        const to = String(body.to ?? "").toUpperCase().trim();
        if (!MAC.test(from) || !MAC.test(to) || from === to) return json({ error: "Identifiants invalides" }, 400);
        // Une transaction SQL (verrous dans un ordre fixe) : jamais de licence
        // perdue ni dupliquee, meme avec deux transferts simultanes.
        const { data: moved, error } = await db.rpc("admin_transfer", { p_from: from, p_to: to, p_ip_hash: ip });
        if (error) {
          const m = error.message ?? "";
          if (m.includes("unknown_device")) return json({ error: "Appareil inconnu : ouvre d'abord l'app sur le nouvel appareil, connecté à Internet." }, 404);
          if (m.includes("no_license")) return json({ error: "Aucune licence sur l'ancien appareil" }, 404);
          if (m.includes("store_purchase")) return json({ error: "Achat de boutique : il suffit de « Restaurer mes achats » sur le nouvel appareil." }, 400);
          if (m.includes("target_active")) return json({ error: "Le nouvel appareil a déjà un accès actif." }, 409);
          throw new Error(m);
        }
        // Renouvellements Stripe : le webhook retrouve la licence par
        // l'identifiant d'abonnement ; la mise a jour des metadonnees n'est
        // qu'un complement (son echec ne perd rien).
        let stripeNote: string | null = null;
        const subId = (moved as { stripe_subscription_id?: string | null })?.stripe_subscription_id;
        if (subId) {
          try {
            await stripe.subscriptions.update(subId, { metadata: { mac: to, plan: String((moved as { plan?: string }).plan ?? "") } });
          } catch (_) {
            stripeNote = "Licence transférée. Stripe n'a pas répondu pour noter le nouvel appareil : les renouvellements seront quand même rattachés à la bonne licence.";
            await audit("transfer_stripe_pending", to, { from });
          }
        }
        return json({ ok: true, warning: stripeNote });
      }

      case "unsuspend": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const { error } = await db.rpc("admin_unsuspend", { p_mac: mac, p_ip_hash: ip });
        if (error) {
          if ((error.message ?? "").includes("unknown_device")) return json({ error: "Appareil inconnu." }, 404);
          throw new Error(error.message);
        }
        return json({ ok: true });
      }

      case "audit": {
        const { from, to, page, size } = paging(body);
        const { data, count } = must(await db.from("admin_audit").select("action, target, detail, created_at", { count: "exact" })
          .order("created_at", { ascending: false }).range(from, to));
        return json({ entries: data ?? [], total: count ?? 0, page, size });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
