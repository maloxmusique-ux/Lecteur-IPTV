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
export async function saveSubscription(sub: Stripe.Subscription, mac?: string) {
  const device = mac ?? sub.metadata?.mac;
  if (!device) return;
  const { data: cur } = must(await db.from("licenses").select("*").eq("mac", device).maybeSingle());
  if (cur) {
    const curActive = cur.status !== "expired" && (cur.expires_at === null || new Date(cur.expires_at) > new Date());
    if (curActive && cur.plan === "lifetime") return;
    // Un achat App Store / Google Play actif n'est pas remplace (le paiement
    // Stripe est refuse en amont). Un acces offert, lui, est remplace par l'abonnement paye.
    if (curActive && (cur.source === "apple" || cur.source === "google")) return;
    if (cur.stripe_subscription_id && cur.stripe_subscription_id !== sub.id) return;
  }
  const plan = sub.metadata?.plan ?? "monthly";
  const alive = ["active", "trialing", "past_due"].includes(sub.status);
  let expires = periodEnd(sub);
  if (sub.status === "past_due") {
    const limit = graceEnd(cur?.paid_through ?? null, periodStart(sub));
    if (!expires || limit < expires) expires = limit;
  }
  must(await db.from("licenses").upsert({
    mac: device,
    plan,
    status: alive ? (sub.cancel_at_period_end ? "canceled" : "active") : "expired",
    expires_at: alive ? expires : (expires ?? new Date().toISOString()),
    paid_through: sub.status === "past_due" ? (cur?.paid_through ?? periodStart(sub)) : periodEnd(sub),
    auto_renew: alive && !sub.cancel_at_period_end,
    source: "stripe",
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    updated_at: new Date().toISOString(),
  }));
}

/** Forfait correspondant a une duree offerte. */
export function planForMonths(months: number): string {
  return months === 0 ? "lifetime" : months === 1 ? "monthly" : months === 3 ? "quarterly"
    : months === 6 ? "semiannual" : months === 12 ? "yearly" : "monthly";
}

/**
 * Donne un acces gratuit a un appareil (code cadeau ou activation par le portail).
 * Une duree s'ajoute a l'acces offert deja en cours. Renvoie une erreur si
 * l'appareil a un abonnement payant qui se renouvelle (a annuler d'abord).
 */
/** Raison pour laquelle on ne peut pas offrir d'acces (null = possible). */
export async function grantBlocker(mac: string): Promise<string | null> {
  const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const active = l && l.status !== "expired" && (l.expires_at === null || new Date(l.expires_at) > new Date());
  if (active && l.source !== "gift" && l.auto_renew) return "already_subscribed";
  if (active && l.plan === "lifetime") return "already_lifetime";
  return null;
}

export async function grantAccess(mac: string, months: number, note: string | null): Promise<string | null> {
  const blocked = await grantBlocker(mac);
  if (blocked) return blocked;
  const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const now = new Date();
  const active = l && l.status !== "expired" && (l.expires_at === null || new Date(l.expires_at) > now);
  let expires: string | null = null;
  if (months > 0) {
    const base = active && l.expires_at ? new Date(l.expires_at) : now;
    base.setMonth(base.getMonth() + months);
    expires = base.toISOString();
  }
  must(await db.from("licenses").upsert({
    mac,
    plan: planForMonths(months),
    status: "active",
    expires_at: expires,
    auto_renew: false,
    source: "gift",
    stripe_subscription_id: null,
    note,
    updated_at: now.toISOString(),
  }));
  return null;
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

/** Cle Ed25519 de signature des licences.
 *  LICENSE_ED25519_PRIVATE_KEY : graine de 32 octets en base64url (generee
 *  par tool/generate_license_keys.sh). A defaut : cle derivee du serveur. */
function licenseKey() {
  signingKey ??= (async () => {
    const given = Deno.env.get("LICENSE_ED25519_PRIVATE_KEY")?.trim();
    let seed: Uint8Array<ArrayBuffer>;
    if (given) {
      seed = fromB64url(given);
      if (seed.length !== 32) throw new Error("LICENSE_ED25519_PRIVATE_KEY invalide (32 octets attendus)");
    } else {
      seed = await hkdf("license-ed25519-v1");
    }
    // Enveloppe PKCS#8 d'une cle Ed25519 brute.
    const prefix = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
    const pkcs8 = new Uint8Array([...prefix, ...seed]);
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    const pub = String(jwk.x);
    return { priv, pub, kid: await keyId(pub) };
  })();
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

const isActive = (l: { status: string | null; expires_at: string | null } | null, now = Date.now()) =>
  !!l && !!l.status && l.status !== "expired" && (l.expires_at === null || new Date(l.expires_at).getTime() > now);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-session" },
    });
  }
  const ph = await passHash();
  if (!ph) return json({ error: "Le mot de passe ADMIN_PASSWORD n'est pas configuré (10 caractères minimum)." }, 503);

  const ip = await ipHash(req);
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

    const { data: rev } = await db.from("admin_state").select("value").eq("key", "revoked_before").maybeSingle();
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
        const now = Date.now();
        const { count: devices } = must(await db.from("devices").select("mac", { count: "exact", head: true }));
        const { data: inTrial } = must(await db.from("devices").select("mac")
          .gt("trial_ends_at", new Date(now).toISOString()));
        const { data: lic } = must(await db.from("licenses").select("mac, plan, status, expires_at, source, auto_renew"));
        const { data: devs } = must(await db.from("devices").select("platform"));
        const { data: pays } = must(await db.from("payments").select("amount_cents, created_at, plan"));
        const { data: arch } = must(await db.from("payments_archive").select("amount_cents, paid_at"));
        const active = (lic ?? []).filter((l) => isActive(l, now));
        const licensed = new Set((lic ?? []).map((l) => l.mac));
        const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
        const year = new Date(month); year.setMonth(0);
        const all = [
          ...(pays ?? []).map((p) => ({ c: p.amount_cents, d: new Date(p.created_at), plan: p.plan })),
          ...(arch ?? []).map((p) => ({ c: p.amount_cents, d: new Date(p.paid_at), plan: null })),
        ];
        const sum = (f: (x: { c: number; d: Date; plan: string | null }) => boolean) =>
          all.filter(f).reduce((a, x) => a + x.c, 0);
        const platforms: Record<string, number> = {};
        for (const d of devs ?? []) {
          const p = String(d.platform || "inconnu").split(/[ /]/)[0].toLowerCase();
          platforms[p] = (platforms[p] ?? 0) + 1;
        }
        return json({
          devices: devices ?? 0,
          // Essai en cours = date d'essai pas finie et aucune licence.
          trials: (inTrial ?? []).filter((d) => !licensed.has(d.mac)).length,
          active: active.length,
          paying: active.filter((l) => ["stripe", "apple", "google"].includes(l.source)).length,
          gifted: active.filter((l) => l.source === "gift").length,
          lifetime: active.filter((l) => l.plan === "lifetime").length,
          renewing: active.filter((l) => l.auto_renew).length,
          expired: (lic ?? []).length - active.length,
          bySource: active.reduce((a: Record<string, number>, l) => ({ ...a, [l.source]: (a[l.source] ?? 0) + 1 }), {}),
          platforms,
          revenueMonth: sum((x) => x.d >= month),
          revenueYear: sum((x) => x.d >= year),
          revenueTotal: sum(() => true),
          revenueLifetime: sum((x) => x.plan === "lifetime"),
          refunds: -sum((x) => x.c < 0),
        });
      }

      case "payments": {
        const { data } = must(await db.from("payments").select("id, mac, plan, amount_cents, currency, created_at")
          .order("created_at", { ascending: false }).limit(100));
        return json({ payments: data ?? [] });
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
        const err = await grantAccess(mac, months, note);
        if (err === "already_subscribed") return json({ error: "Cet appareil a un abonnement payant actif." }, 400);
        if (err === "already_lifetime") return json({ error: "Cet appareil a déjà un accès à vie." }, 400);
        await audit("grant", mac, { months, note });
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
        let query = db.from("dashboard").select("*").limit(200);
        if (q) query = query.ilike("mac", `%${q}%`);
        if (filter === "gift") query = query.eq("source", "gift");
        if (filter === "paid") query = query.in("source", ["stripe", "apple", "google"]);
        if (filter === "expired") query = query.eq("status", "expired");
        const { data } = must(await query);
        return json({ devices: data ?? [] });
      }

      case "history": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const [d, l, p, r, s, a] = await Promise.all([
          db.from("devices").select("mac, platform, created_at, last_seen_at, trial_ends_at").eq("mac", mac).maybeSingle(),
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

      case "audit": {
        const { data } = must(await db.from("admin_audit").select("action, target, detail, created_at")
          .order("created_at", { ascending: false }).limit(150));
        return json({ entries: data ?? [] });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
