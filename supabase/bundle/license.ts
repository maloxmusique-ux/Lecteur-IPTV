// Fichier genere par supabase/bundle/build.py a partir de supabase/functions/license.
// Ne pas modifier a la main : modifier les sources puis relancer le script.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import * as x509 from "npm:@peculiar/x509@1.12.3";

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

// ---- _shared/stores.ts ----
// Verification serveur des achats App Store et Google Play.
//
// Apple : les transactions StoreKit 2 et les notifications App Store Server
// (V2) sont des JWS signes par Apple. On verifie la chaine de certificats
// jusqu'a la racine « Apple Root CA - G3 » (empreinte figee ci-dessous) et la
// signature ES256 : aucune cle Apple n'est necessaire pour cela.
//
// Google : l'achat est relu aupres de la Google Play Developer API avec un
// compte de service (secret GOOGLE_SERVICE_ACCOUNT, JSON). Sans ce secret,
// la verification Google repond « store_not_configured ».


x509.cryptoProvider.set(crypto);

/** SHA-256 du certificat Apple Root CA - G3 (apple.com/certificateauthority). */
const APPLE_ROOT_G3_SHA256 = "63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179";
/** Extensions Apple : certificat de signature des recus et intermediaire WWDR. */
const OID_LEAF = "1.2.840.113635.100.6.11.1";
const OID_INTERMEDIATE = "1.2.840.113635.100.6.2.1";

export const APPLE_BUNDLE_ID = Deno.env.get("APPLE_BUNDLE_ID") ?? "com.canalixtv.player";
export const GOOGLE_PACKAGE = Deno.env.get("GOOGLE_PACKAGE") ?? "com.canalixtv.app";

/** Produits des boutiques -> forfaits Canalix (memes ids sur les deux boutiques). */
export const PRODUCT_PLANS: Record<string, string> = {
  canalix_monthly: "monthly",
  canalix_quarterly: "quarterly",
  canalix_semiannual: "semiannual",
  canalix_yearly: "yearly",
  canalix_lifetime: "lifetime",
};

function bytesToHex(b: Uint8Array): string {
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Verifie un JWS Apple et renvoie son contenu. [rootSha256] ne sert qu'aux tests. */
export async function verifyAppleJws(
  jws: string,
  rootSha256 = Deno.env.get("APPLE_ROOT_SHA256_TEST") ?? APPLE_ROOT_G3_SHA256,
  // deno-lint-ignore no-explicit-any
): Promise<any> {
  const parts = jws.split(".");
  if (parts.length !== 3) throw new Error("bad_jws");
  const header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
  if (header.alg !== "ES256" || !Array.isArray(header.x5c) || header.x5c.length < 3) throw new Error("bad_jws_header");
  const certs = header.x5c.map((c: string) => new x509.X509Certificate(Uint8Array.from(atob(c), (ch) => ch.charCodeAt(0))));
  const [leaf, inter, root] = certs;

  const rootHash = bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", root.rawData)));
  if (rootHash !== rootSha256) throw new Error("untrusted_root");
  const pinned = !Deno.env.get("APPLE_ROOT_SHA256_TEST");
  if (pinned) {
    if (!leaf.getExtension(OID_LEAF)) throw new Error("bad_leaf");
    if (!inter.getExtension(OID_INTERMEDIATE)) throw new Error("bad_intermediate");
  }
  if (!(await inter.verify({ publicKey: await root.publicKey.export(), signatureOnly: true }))) throw new Error("bad_chain");
  if (!(await leaf.verify({ publicKey: await inter.publicKey.export(), signatureOnly: true }))) throw new Error("bad_chain");

  const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
  // Validite des certificats au moment de la signature par Apple.
  const at = new Date(payload.signedDate ?? Date.now());
  for (const c of certs) {
    if (at < c.notBefore || at > c.notAfter) throw new Error("expired_cert");
  }
  const key = await leaf.publicKey.export({ name: "ECDSA", namedCurve: "P-256" }, ["verify"]);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    fromB64url(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new Error("bad_signature");
  return payload;
}

/** Fin d'acces Apple : fin de periode, ou fin du delai de grace s'il est plus tard. */
function appleEnd(expires?: number, grace?: number): string | null {
  if (!expires) return null;
  return new Date(Math.max(expires, grace ?? 0)).toISOString();
}

export interface StoreState {
  id: string;
  store: "apple" | "google";
  productId: string;
  plan: string;
  expiresAt: string | null;
  revoked: boolean;
  autoRenew: boolean | null;
  environment: string;
  token?: string;
}

/** Transaction StoreKit 2 (jwsRepresentation) -> etat de l'achat.
 *  [renewal] : infos de renouvellement deja verifiees (notifications V2),
 *  pour le renouvellement automatique et le delai de grace de facturation. */
// deno-lint-ignore no-explicit-any
export async function appleTransaction(jws: string, renewal?: any): Promise<StoreState> {
  const t = await verifyAppleJws(jws);
  if (t.bundleId !== APPLE_BUNDLE_ID) throw new Error("wrong_app");
  const plan = PRODUCT_PLANS[t.productId];
  if (!plan) throw new Error("unknown_product");
  // Achats de test (Sandbox, TestFlight) : acceptes par defaut, car Apple teste
  // l'app avec. APPLE_ACCEPT_SANDBOX=0 les refuse une fois l'app publiee.
  if (t.environment === "Sandbox" && Deno.env.get("APPLE_ACCEPT_SANDBOX") === "0") throw new Error("sandbox_refused");
  return {
    id: `apple:${t.originalTransactionId}`,
    store: "apple",
    productId: t.productId,
    plan,
    expiresAt: appleEnd(t.expiresDate, renewal?.gracePeriodExpiresDate),
    revoked: !!t.revocationDate,
    autoRenew: renewal ? renewal.autoRenewStatus === 1 : null,
    environment: String(t.environment ?? ""),
  };
}

// ---------------------------------------------------------------- Google

let googleToken: { value: string; exp: number } | null = null;

async function googleAccessToken(): Promise<string> {
  if (googleToken && googleToken.exp > Date.now() + 60_000) return googleToken.value;
  const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT");
  if (!raw) throw new Error("store_not_configured");
  const sa = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/androidpublisher",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${b64url(sig)}`,
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error("google_auth_failed");
  googleToken = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return googleToken.value;
}

async function googleGet(path: string) {
  const res = await fetch(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${GOOGLE_PACKAGE}/${path}`,
    { headers: { Authorization: `Bearer ${await googleAccessToken()}` } },
  );
  if (res.status === 404 || res.status === 410) throw new Error("purchase_not_found");
  if (!res.ok) throw new Error(`google_${res.status}`);
  return res.json();
}

/** Achat Google Play (jeton de l'app) -> etat de l'achat. */
export async function googlePurchase(productId: string, token: string): Promise<StoreState> {
  const plan = PRODUCT_PLANS[productId];
  if (!plan) throw new Error("unknown_product");
  const id = `google:${(await sha256hex(token)).slice(0, 40)}`;
  if (plan === "lifetime") {
    const p = await googleGet(`purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`);
    // purchaseState : 0 achete, 1 annule (rembourse), 2 en attente.
    return {
      id, store: "google", productId, plan, expiresAt: null,
      revoked: p.purchaseState !== 0, autoRenew: false,
      environment: p.purchaseType === 0 ? "Sandbox" : "Production", token,
    };
  }
  const s = await googleGet(`purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`);
  // deno-lint-ignore no-explicit-any
  const item = (s.lineItems ?? []).find((l: any) => l.productId === productId) ?? (s.lineItems ?? [])[0];
  const state = String(s.subscriptionState ?? "");
  return {
    id, store: "google", productId, plan,
    // Annule, en attente ou expire : l'acces suit la date de fin.
    expiresAt: item?.expiryTime ?? null,
    // Rembourse et retire par Google.
    revoked: state === "SUBSCRIPTION_STATE_REVOKED",
    autoRenew: item?.autoRenewingPlan?.autoRenewEnabled ?? null,
    environment: s.testPurchase ? "Sandbox" : "Production",
    token,
  };
}

// ---- _shared/entitlements.ts ----
// Achats App Store / Google Play verifies : un achat debloque un seul
// appareil a la fois. Utilise par license (achat, restauration) et par
// store-notifications (renouvellement, remboursement, fin).


/** Nombre de fois qu'un achat boutique peut changer d'appareil par 30 jours. */
const STORE_TRANSFERS_PER_MONTH = 3;

/** Enregistre l'etat d'un achat boutique et l'applique a l'appareil. */
export async function applyStore(mac: string, s: StoreState) {
  const { data: prev } = must(await db.from("store_purchases").select("*").eq("id", s.id).maybeSingle());
  let transfers = prev?.transfers ?? 0;
  let transferredAt: string | null = prev?.transferred_at ?? null;
  if (prev?.mac && prev.mac !== mac) {
    // Restauration sur un autre appareil : l'achat change d'appareil
    // (3 fois par periode de 30 jours au plus, contre le partage).
    const windowOpen = transferredAt && Date.now() - new Date(transferredAt).getTime() < 30 * 86400000;
    if (windowOpen && transfers >= STORE_TRANSFERS_PER_MONTH) return "too_many_transfers";
    if (!windowOpen) {
      transfers = 0;
      transferredAt = new Date().toISOString();
    }
    transfers += 1;
  }
  must(await db.from("store_purchases").upsert({
    id: s.id, store: s.store, product_id: s.productId, plan: s.plan, mac,
    expires_at: s.expiresAt, revoked: s.revoked, auto_renew: s.autoRenew,
    environment: s.environment, token: s.token ?? prev?.token ?? null,
    transfers, transferred_at: transferredAt, updated_at: new Date().toISOString(),
  }));
  await syncStoreLicense(mac);
  // L'ancien appareil perd l'acces qui venait de cet achat.
  if (prev?.mac && prev.mac !== mac) await syncStoreLicense(prev.mac);
  return null;
}

/** Licence d'un appareil a partir de ses achats boutiques verifies. */
export async function syncStoreLicense(mac: string) {
  const { data: purchases } = must(await db.from("store_purchases").select("*").eq("mac", mac));
  const now = Date.now();
  const valid = (purchases ?? []).filter((p) =>
    !p.revoked && (p.expires_at === null || new Date(p.expires_at).getTime() > now)
  );
  const { data: cur } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const curActive = cur && cur.status !== "expired" &&
    (cur.expires_at === null || new Date(cur.expires_at).getTime() > now);
  if (!valid.length) {
    // Plus d'achat valide : on ne retire que l'acces qui venait de la boutique.
    if (cur && (cur.source === "apple" || cur.source === "google") && curActive) {
      must(await db.from("licenses").update({
        status: "expired", auto_renew: false,
        expires_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("mac", mac));
    }
    return;
  }
  const best = valid.find((p) => p.expires_at === null) ??
    valid.reduce((a, b) => (new Date(a.expires_at).getTime() >= new Date(b.expires_at).getTime() ? a : b));
  // Abonnement Stripe en cours : il reste la source (pas de melange).
  if (curActive && cur.source === "stripe" && cur.auto_renew) return;
  // Un acces a vie deja acquis ailleurs (Stripe, cadeau) n'est pas remplace.
  if (curActive && cur.plan === "lifetime" && cur.source !== best.store) return;
  must(await db.from("licenses").upsert({
    mac,
    plan: best.plan,
    status: best.auto_renew === false && best.expires_at ? "canceled" : "active",
    expires_at: best.expires_at,
    auto_renew: best.expires_at === null ? false : best.auto_renew !== false,
    source: best.store,
    stripe_subscription_id: null,
    note: best.environment === "Sandbox" ? "Achat de test (bac a sable)" : null,
    updated_at: new Date().toISOString(),
  }));
}


/** Notification d'une boutique : met a jour un achat deja connu, sans
 *  changer d'appareil. Un achat inconnu est ignore (l'app l'enverra). */
export async function updateStoreState(s: StoreState): Promise<boolean> {
  const { data: prev } = must(await db.from("store_purchases").select("mac, token").eq("id", s.id).maybeSingle());
  if (!prev) return false;
  must(await db.from("store_purchases").update({
    product_id: s.productId, plan: s.plan, expires_at: s.expiresAt, revoked: s.revoked,
    auto_renew: s.autoRenew, environment: s.environment, token: s.token ?? prev.token,
    updated_at: new Date().toISOString(),
  }).eq("id", s.id));
  if (prev.mac) await syncStoreLicense(prev.mac);
  return true;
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

// ---- license/index.ts ----
// Licence d'un appareil : statut, paiement, annulation, codes, achats des
// boutiques, suppression. Appelee par l'app avec { action, device, secret, ... }.
//
// Securite (V2) :
//  - chaque reponse de statut contient une licence signee (Ed25519) que l'app
//    verifie : modifier le cache local ne debloque rien ;
//  - un meme identifiant ne recommence jamais son essai (empreinte gardee) et
//    une adresse IP ne cree qu'un nombre limite d'essais par jour ;
//  - les codes cadeaux sont consommes en une seule operation SQL ;
//  - les achats Apple / Google sont verifies par le serveur.





const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const TRIAL_DAYS = Number(Deno.env.get("TRIAL_DAYS") ?? "7");
const APP_NAME = Deno.env.get("APP_NAME") ?? "Canalix";
/** Nouveaux essais gratuits par adresse IP et par 24 h. */
const TRIALS_PER_IP = Number(Deno.env.get("TRIALS_PER_IP") ?? "3");

function page(title: string, text: string): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F8FA;color:#14171C;
font-family:system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:28px}p{color:#555;font-size:18px}</style>
</head><body><div><h1>${title}</h1><p>${text}</p></div></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const checkedPrices = new Map<string, string | null>();

/** Verifie une fois par instance que le prix Stripe correspond au forfait. */
async function checkStripePrice(plan: string, priceId: string): Promise<string | null> {
  const key = `${plan}:${priceId}`;
  if (checkedPrices.has(key)) return checkedPrices.get(key)!;
  const pr = await stripe.prices.retrieve(priceId);
  const err = priceProblem(plan, pr);
  checkedPrices.set(key, err);
  return err;
}

/** Reseaux differents permis par 24 h pour une tele (Samsung, LG). */
const TV_NETWORKS_PER_DAY = Number(Deno.env.get("TV_NETWORKS_PER_DAY") ?? "4");

/** Comparaison a duree constante de deux empreintes hexadecimales. */
function sameHex(a: string, b: string): boolean {
  if (typeof a !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function status(mac: string, suspended = false) {
  const { data: d } = must(await db.from("devices").select("*").eq("mac", mac).single());
  const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const { data: pays } = must(await db.from("payments").select("*").eq("mac", mac)
    .order("created_at", { ascending: false }).limit(24));
  const now = Date.now();
  const paidActive = l && l.status !== "expired" &&
    (l.expires_at === null || new Date(l.expires_at).getTime() > now);
  const inTrial = new Date(d.trial_ends_at).getTime() > now;
  // Appareil suspendu (secret copie) : aucun acces tant que le support n'a
  // pas leve la suspension ; la licence signee le dit aussi hors ligne.
  const st = suspended ? "expired" : paidActive ? "active" : (!l && inTrial ? "trial" : "expired");
  const body = {
    status: st,
    trialEndsAt: d.trial_ends_at,
    // Pourquoi l'essai a ete refuse (deja utilise, limite du reseau).
    trialNote: d.trial_note ?? null,
    suspended,
    plan: l?.plan ?? null,
    expiresAt: l?.expires_at ?? null,
    autoRenew: paidActive ? (l?.auto_renew ?? false) : false,
    source: l?.source ?? "",
    payments: (pays ?? []).map((p) => ({
      date: p.created_at,
      amount: p.amount_cents,
      currency: p.currency,
      plan: p.plan,
      receiptUrl: p.receipt_url ?? "",
    })),
    serverTime: new Date(now).toISOString(),
  };
  // Licence signee : ce que l'app a le droit de croire hors ligne.
  const token = await signLicense({
    d: mac,
    s: st,
    p: body.plan,
    e: body.expiresAt,
    t: body.trialEndsAt,
    // Renouvellement Stripe en cours : 3 jours de grace hors ligne apres la fin.
    r: !!paidActive && l?.source === "stripe" && !!l?.auto_renew,
    iat: now,
  });
  return { ...body, token };
}


/** Essais par adresse IP : 3 par 24 h, 6 par 30 jours. Au dela, l'appareil
 *  est cree sans essai (raison inscrite) ; il peut acheter ou demander un
 *  acces au support. */
const TRIALS_PER_MONTH = Number(Deno.env.get("TRIALS_PER_IP_MONTH") ?? "6");

/** Identifiant inconnu : creation, sans redonner un essai deja utilise.
 *  Un essai est deja utilise si l'identifiant OU l'indice d'installation
 *  (empreinte calculee par l'app, ex. ANDROID_ID) a deja eu un essai. */
async function register(ip: string, mac: string, hash: string, platform: string, rawHint: unknown) {
  const idHash = await sha256hex(`canalix-device:${mac}`);
  const hint = typeof rawHint === "string" && /^[0-9a-f]{64}$/.test(rawHint)
    ? await sha256hex(`canalix-hint-srv:${rawHint}`)
    : null;
  const hashes = hint ? [idHash, hint] : [idHash];
  const { data: seen } = must(await db.from("trial_history").select("trial_ends_at").in("id_hash", hashes)
    .order("trial_ends_at", { ascending: true }).limit(1));
  let trialEnds: string;
  let note: string | null = null;
  if (!serverTrial(platform)) {
    trialEnds = new Date().toISOString(); // essai de l'App Store, rien a noter ici
  } else if (seen && seen.length) {
    trialEnds = seen[0].trial_ends_at; // essai deja utilise sur cet appareil
    if (new Date(trialEnds).getTime() <= Date.now()) note = "already_used";
  } else {
    const day = new Date(Date.now() - 86400000).toISOString();
    const month = new Date(Date.now() - 30 * 86400000).toISOString();
    const { count: perDay } = must(await db.from("device_creations").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).gte("created_at", day));
    const { count: perMonth } = must(await db.from("device_creations").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).gte("created_at", month));
    const limited = (perDay ?? 0) >= TRIALS_PER_IP || (perMonth ?? 0) >= TRIALS_PER_MONTH;
    trialEnds = limited ? new Date().toISOString() : new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString();
    if (limited) note = "network_limit";
    must(await db.from("device_creations").insert({ ip_hash: ip }));
    // Les traces d'adresse IP (empreintes) ne sont gardees que 30 jours.
    await db.from("device_creations").delete().lt("created_at", month);
    must(await db.from("trial_history").upsert(hashes.map((h) => ({ id_hash: h, trial_ends_at: trialEnds })), {
      onConflict: "id_hash", ignoreDuplicates: true,
    }));
  }
  const { error } = await db.from("devices").insert({
    mac, secret_hash: hash, platform, trial_ends_at: trialEnds, trial_note: note,
  });
  if (error) {
    // Creation simultanee : on relit et on verifie le secret.
    const { data: again } = must(await db.from("devices").select("secret_hash").eq("mac", mac).maybeSingle());
    if (!again || again.secret_hash !== hash) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (req.method === "GET") {
    const u = new URL(req.url);
    // Cle publique de verification des licences (a inscrire dans l'app).
    if (u.searchParams.has("pubkey")) {
      try {
        return json({ ed25519: await licensePublicKey(), kid: await licenseKeyId() });
      } catch (e) {
        if (e instanceof LicenseKeyError) return json({ error: e.message }, 503);
        throw e;
      }
    }
    // Pages affichees apres le paiement Stripe.
    if (u.searchParams.has("done")) {
      return page("Paiement reçu", `Merci ! Retourne dans ${APP_NAME} : ton appareil se débloque dès que le paiement est confirmé.`);
    }
    return page("Paiement annulé", `Aucun montant n'a été prélevé. Tu peux retourner dans ${APP_NAME}.`);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { action, device, secret, platform, plan, code: rawCode } = body;
    const mac = String(device ?? "").toUpperCase();
    if (!MAC.test(mac) || typeof secret !== "string" || secret.length < 16 || secret.length > 200) {
      return json({ error: "invalid device" }, 400);
    }
    // Limites de requetes (cote base, atomiques) : par adresse, par appareil
    // et au total. L'appareil et le total ne dependent d'aucun en-tete HTTP.
    const ip = await ipHash(req);
    // Base indisponible : refus explicite (503), jamais d'acces par defaut.
    const lim = await checkLimits((f, a) => db.rpc(f, a), [
      { key: `lic:ip:${ip}`, limit: 120, windowSeconds: 60 },
      { key: `lic:dev:${mac}`, limit: 30, windowSeconds: 60 },
      { key: "lic:all", limit: 6000, windowSeconds: 60 },
    ]);
    if (lim === "unavailable") return json({ error: "rate_limit_unavailable" }, 503);
    if (lim === "limited") return json({ error: "rate_limited" }, 429);

    // Appareil : creation au premier appel, puis verification du secret.
    const hash = await sha256(secret);
    const { data: existing } = must(await db.from("devices").select("secret_hash").eq("mac", mac).maybeSingle());
    if (!existing) {
      if (action === "delete") return json({ deleted: true });
      if (!(await register(ip, mac, hash, String(platform ?? "").slice(0, 40), body.hint))) {
        return json({ error: "forbidden" }, 403);
      }
    } else if (!sameHex(existing.secret_hash, hash)) {
      return json({ error: "forbidden" }, 403);
    } else {
      await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("mac", mac);
    }

    // Reseaux vus par l'appareil : une tele dont le secret est copie sur
    // d'autres teles apparait sur plusieurs reseaux et est suspendue.
    if (action !== "delete") {
      const { data: suspended, error: netErr } = await db.rpc("note_device_network", {
        p_mac: mac, p_ip_hash: ip, p_max_tv: TV_NETWORKS_PER_DAY,
      });
      if (netErr) throw new Error(netErr.message);
      if (suspended === true) return json(await status(mac, true));
    }

    switch (action) {
      case "status":
        return json(await status(mac));

      case "checkout": {
        const p = String(plan ?? "");
        const price = priceFor(p);
        if (!PLANS[p] || !price) return json({ error: "unknown plan" }, 400);
        // Le prix configure dans Stripe doit etre exactement celui annonce.
        const priceErr = await checkStripePrice(p, price);
        if (priceErr) {
          console.error(priceErr);
          return json({ error: "price_misconfigured" }, 503);
        }
        const { data: l } = must(await db.from("licenses").select("plan, status, expires_at, source, auto_renew").eq("mac", mac).maybeSingle());
        if (l && l.plan === "lifetime" && l.status !== "expired" && l.expires_at === null) {
          return json({ error: "already_lifetime" }, 400);
        }
        // Abonnement App Store / Google Play en cours : pas de double paiement.
        if (l && l.status !== "expired" && l.expires_at && new Date(l.expires_at).getTime() > Date.now() &&
          (l.source === "apple" || l.source === "google") && l.auto_renew) {
          return json({ error: "already_subscribed" }, 400);
        }
        const recurring = PLANS[p].months > 0;
        const base = new URL(req.url);
        base.search = "";
        const session = await stripe.checkout.sessions.create({
          mode: recurring ? "subscription" : "payment",
          line_items: [{ price, quantity: 1 }],
          client_reference_id: mac,
          metadata: { mac, plan: p },
          ...(recurring
            ? { subscription_data: { metadata: { mac, plan: p } } }
            : { payment_intent_data: { metadata: { mac, plan: p } }, customer_creation: "always" }),
          automatic_tax: { enabled: Deno.env.get("STRIPE_TAX") === "1" },
          allow_promotion_codes: true,
          locale: "auto",
          success_url: `${base.toString()}?done=1`,
          cancel_url: `${base.toString()}?cancel=1`,
        });
        return json({ url: session.url });
      }

      case "store": {
        // Achat App Store / Google Play a verifier.
        const store = String(body.store ?? "");
        let state: StoreState;
        try {
          if (store === "apple") {
            state = await appleTransaction(String(body.data ?? ""));
          } else if (store === "google") {
            state = await googlePurchase(String(body.product ?? ""), String(body.data ?? ""));
          } else {
            return json({ error: "unknown store" }, 400);
          }
        } catch (e) {
          const m = e instanceof Error ? e.message : "invalid";
          if (m === "store_not_configured") return json({ error: m }, 503);
          console.warn("store verify failed", m);
          return json({ error: "invalid_purchase" }, 400);
        }
        const err = await applyStore(mac, state);
        if (err) return json({ error: err }, 409);
        return json(await status(mac));
      }

      case "delete": {
        // « Supprimer mes donnees » : arret de tout paiement Stripe, montants
        // archives sans lien avec l'appareil (comptabilite), puis effacement
        // de l'appareil, de sa licence, de ses paiements et de ses codes.
        // Seule une empreinte de l'identifiant reste (trial_history), pour
        // qu'il ne recommence pas un essai gratuit.
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (l?.stripe_subscription_id) {
          try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja annule */ }
        }
        if (l?.stripe_customer_id) {
          try { await stripe.customers.del(l.stripe_customer_id); } catch (_) { /* deja supprime */ }
        }
        const { data: pays } = must(await db.from("payments")
          .select("id, plan, amount_cents, currency, created_at").eq("mac", mac));
        if (pays && pays.length) {
          must(await db.from("payments_archive").upsert(pays.map((p) => ({
            id: p.id, plan: p.plan, amount_cents: p.amount_cents, currency: p.currency, paid_at: p.created_at,
          }))));
        }
        must(await db.from("devices").delete().eq("mac", mac));
        return json({ deleted: true });
      }

      case "cancel":
      case "resume": {
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (!l?.stripe_subscription_id) return json({ error: "no subscription" }, 400);
        await stripe.subscriptions.update(l.stripe_subscription_id, {
          cancel_at_period_end: action === "cancel",
        });
        must(await db.from("licenses").update({
          auto_renew: action === "resume",
          status: action === "cancel" ? "canceled" : "active",
          updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        return json(await status(mac));
      }

      case "redeem": {
        // Code cadeau : "CANALIX-ABCD-EFGH" (tirets et espaces ignores).
        const code = String(rawCode ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);
        // Code consomme ET licence activee dans la meme transaction SQL :
        // si l'activation echoue, le code reste disponible.
        const { error } = await db.rpc("redeem_and_grant", { p_code: code, p_mac: mac });
        if (error) {
          const m = String(error.message ?? "");
          for (const k of ["invalid_code", "already_redeemed", "used", "already_subscribed", "already_lifetime"]) {
            if (m.includes(k)) return json({ error: k }, 400);
          }
          throw error;
        }
        return json(await status(mac));
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    // Cle de signature absente ou invalide : erreur explicite, aucune licence.
    if (e instanceof LicenseKeyError) {
      console.error(`Licences impossibles a signer : ${e.message}`);
      return json({ error: e.message }, 503);
    }
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
