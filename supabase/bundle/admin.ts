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

/** Prix annonces dans l'app (cents, dollars canadiens). Ne pas modifier
 *  sans changer aussi lib/config/brand.dart (Plan) et les boutiques. */
export const PLAN_CENTS: Record<string, number> = {
  monthly: 299, quarterly: 799, semiannual: 1299, yearly: 1999, lifetime: 3999,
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

/** Cle Ed25519 de signature des licences : LICENSE_ED25519_PRIVATE_KEY,
 *  graine de 32 octets en base64url generee par tool/generate_license_keys.sh.
 *  OBLIGATOIRE : il n'y a aucune cle de secours (ni derivee de la cle
 *  service_role). Absente ou invalide : aucune licence n'est signee.
 *  LICENSE_ED25519_PUBLIC_KEY (facultatif) : si present, la cle privee doit
 *  y correspondre, sinon refus (erreur de copie detectee tout de suite).
 *  La cle n'apparait jamais dans les messages d'erreur ni les journaux. */
export class LicenseKeyError extends Error {}

function licenseKey() {
  signingKey ??= (async () => {
    const given = Deno.env.get("LICENSE_ED25519_PRIVATE_KEY")?.trim() ?? "";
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
    const expected = Deno.env.get("LICENSE_ED25519_PUBLIC_KEY")?.trim();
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

/** Jeton de session du portail (12 h), lie a l'empreinte du mot de passe :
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

// ---- admin/index.ts ----
// Portail administrateur : tableau de bord, codes cadeaux, licences,
// historique et journal des actions.
//
// Securite (V2) :
//  - connexion par mot de passe (secret ADMIN_PASSWORD) et, si le secret
//    ADMIN_TOTP_SECRET existe, code a 6 chiffres d'une app d'authentification ;
//  - blocage apres 10 echecs en 15 min par adresse (50 au total) ;
//  - session signee de 12 h : le mot de passe n'est envoye qu'a la connexion ;
//  - chaque action qui modifie quelque chose est inscrite au journal ;
//  - aucune cle secrete dans le portail (il ne connait que la cle publique).



const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
// Sans 0/O, 1/I/L : faciles a dicter et a taper avec une telecommande.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const DURATIONS = [0, 1, 3, 6, 12];
const FAILS_PER_IP = 10;
const FAILS_GLOBAL = 50;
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

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function passHash(): Promise<string | null> {
  const expected = Deno.env.get("ADMIN_PASSWORD") ?? "";
  return expected.length < 10 ? null : await sha256(expected);
}

/** Pagination : page (0...), taille 10 a 200 (50 par defaut). */
function paging(body: Record<string, unknown>) {
  const size = Math.min(200, Math.max(10, Math.floor(Number(body.size ?? 50)) || 50));
  const page = Math.max(0, Math.floor(Number(body.page ?? 0)) || 0);
  return { from: page * size, to: page * size + size - 1, page, size };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-session" },
    });
  }
  const ph = await passHash();
  if (!ph) return json({ error: "Le mot de passe ADMIN_PASSWORD n'est pas configuré (10 caractères minimum)." }, 503);

  const ip = await ipHash(req);
  // Limite generale (base, atomique) : par adresse et au total, en plus du
  // blocage des connexions ratees. Le total ne depend d'aucun en-tete.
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

  const audit = async (what: string, target: string | null, detail: Record<string, unknown> = {}) => {
    await db.from("admin_audit").insert({ action: what, target, detail, ip_hash: ip });
  };

  try {
    // ------------------------------------------------------------ Connexion
    if (action === "login") {
      const since = new Date(Date.now() - WINDOW_MS).toISOString();
      const { count: mine } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
        .eq("ip_hash", ip).eq("ok", false).gte("created_at", since));
      const { count: all } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
        .eq("ok", false).gte("created_at", since));
      if ((mine ?? 0) >= FAILS_PER_IP || (all ?? 0) >= FAILS_GLOBAL) {
        return json({ error: "Trop d'essais. Réessaie dans 15 minutes." }, 429);
      }
      const given = await sha256(String(body.password ?? ""));
      const totp = Deno.env.get("ADMIN_TOTP_SECRET");
      let ok = sameText(given, ph);
      if (ok && totp) {
        // Un code ne sert qu'une fois (pas de rejeu d'un code intercepte).
        const step = await totpStep(totp, String(body.otp ?? ""));
        ok = step !== null && !(await db.from("admin_totp_used").insert({ step })).error;
        await db.from("admin_totp_used").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString());
      }
      must(await db.from("admin_attempts").insert({ ip_hash: ip, ok }));
      // Menage : on ne garde que 30 jours de tentatives.
      await db.from("admin_attempts").delete().lt("created_at", new Date(Date.now() - 30 * 86400000).toISOString());
      // Journal des actions : 2 ans au plus (politique de confidentialite).
      await db.from("admin_audit").delete().lt("created_at", new Date(Date.now() - 730 * 86400000).toISOString());
      if (!ok) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: totp ? "Mot de passe ou code incorrect." : "Mot de passe incorrect.", otp: !!totp }, 401);
      }
      await audit("login", null);
      return json({ token: await newSession(ph), otp: !!totp });
    }

    // Lecture obligatoire : une erreur ici ne doit pas faire accepter une
    // session deconnectee par « Se deconnecter partout ».
    const { data: rev } = must(await db.from("admin_state").select("value").eq("key", "revoked_before").maybeSingle());
    const revokedBefore = Number(rev?.value ?? 0);
    if (!(await checkSession(req.headers.get("x-admin-session") ?? "", ph, revokedBefore))) {
      return json({ error: "session" }, 401);
    }

    switch (action) {
      case "logout": {
        // Deconnecte toutes les sessions ouvertes (tous les appareils).
        must(await db.from("admin_state").upsert({ key: "revoked_before", value: Date.now(), updated_at: new Date().toISOString() }));
        await audit("logout", null);
        return json({ ok: true });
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
