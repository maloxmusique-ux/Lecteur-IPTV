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
import * as x509 from "npm:@peculiar/x509@1.12.3";
import { b64url, fromB64url, sha256hex } from "./security.ts";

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
