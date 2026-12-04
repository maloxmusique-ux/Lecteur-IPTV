// Outils de securite partages : empreintes, signature des licences,
// jetons de session du portail, code a usage unique (TOTP).
import { serverSecret } from "./secrets.ts";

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
