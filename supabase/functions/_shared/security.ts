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
export async function ipHash(req: Request): Promise<string> {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() ||
    req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
  const key = await crypto.subtle.importKey("raw", await hkdf("ip-hash"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip)));
  return b64url(sig).slice(0, 32);
}

// ------------------------------------------------------------ Licences signees

let signingKey: Promise<{ priv: CryptoKey; pub: string }> | null = null;

/** Cle Ed25519 de signature des licences (derivee, stable). */
function licenseKey() {
  signingKey ??= (async () => {
    const seed = await hkdf("license-ed25519-v1");
    // Enveloppe PKCS#8 d'une cle Ed25519 brute.
    const prefix = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];
    const pkcs8 = new Uint8Array([...prefix, ...seed]);
    const priv = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    return { priv, pub: String(jwk.x) };
  })();
  return signingKey;
}

/** Cle publique (base64url) a inscrire dans l'app pour verifier les licences. */
export async function licensePublicKey(): Promise<string> {
  return (await licenseKey()).pub;
}

/** Licence signee : l'app la verifie et la garde hors ligne un temps limite. */
export async function signLicense(payload: Record<string, unknown>): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const { priv } = await licenseKey();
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
  const body = b64url(new TextEncoder().encode(JSON.stringify({ exp, ph: passHash.slice(0, 16) })));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey("admin-session"), new TextEncoder().encode(body)));
  return `${body}.${b64url(sig)}`;
}

export async function checkSession(token: string, passHash: string): Promise<boolean> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey("admin-session"), fromB64url(sig), new TextEncoder().encode(body));
    if (!ok) return false;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof p.exp === "number" && p.exp > Date.now() && p.ph === passHash.slice(0, 16);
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
  if (!/^\d{6}$/.test(code)) return false;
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
    if (String(n).padStart(6, "0") === code) return true;
  }
  return false;
}
