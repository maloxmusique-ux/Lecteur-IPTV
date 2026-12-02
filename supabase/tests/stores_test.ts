// Verification des JWS Apple avec une fausse chaine de certificats.
// APPLE_ROOT_SHA256_TEST remplace l'empreinte de la racine Apple.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import * as x509 from "npm:@peculiar/x509@1.12.3";

x509.cryptoProvider.set(crypto);
const alg = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
const b64 = (u: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(u)));
const b64url = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function chain() {
  const now = Date.now();
  const nb = new Date(now - 86400000), na = new Date(now + 86400000 * 365);
  const rootK = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const interK = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const leafK = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const root = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: "01", name: "CN=Test Root", notBefore: nb, notAfter: na, keys: rootK, signingAlgorithm: alg,
  });
  const inter = await x509.X509CertificateGenerator.create({
    serialNumber: "02", subject: "CN=Test Inter", issuer: root.subject, notBefore: nb, notAfter: na,
    publicKey: interK.publicKey, signingKey: rootK.privateKey, signingAlgorithm: alg,
  });
  const leaf = await x509.X509CertificateGenerator.create({
    serialNumber: "03", subject: "CN=Test Leaf", issuer: inter.subject, notBefore: nb, notAfter: na,
    publicKey: leafK.publicKey, signingKey: interK.privateKey, signingAlgorithm: alg,
  });
  const rootSha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", root.rawData)))
    .map((x) => x.toString(16).padStart(2, "0")).join("");
  return { root, inter, leaf, leafK, rootSha };
}

async function jws(c: Awaited<ReturnType<typeof chain>>, payload: unknown) {
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ alg: "ES256", x5c: [c.leaf, c.inter, c.root].map((x) => b64(x.rawData)) });
  const body = enc(payload);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, c.leafK.privateKey, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

const c = await chain();
Deno.env.set("APPLE_ROOT_SHA256_TEST", c.rootSha);
const stores = await import("../functions/_shared/stores.ts");

const tx = {
  bundleId: "com.canalixtv.player", productId: "canalix_yearly", originalTransactionId: "2000000123",
  expiresDate: Date.now() + 86400000 * 30, environment: "Sandbox", signedDate: Date.now(),
};

Deno.test("Apple : transaction valide acceptee et convertie", async () => {
  const s = await stores.appleTransaction(await jws(c, tx));
  assertEquals(s.id, "apple:2000000123");
  assertEquals(s.plan, "yearly");
  assertEquals(s.revoked, false);
  assert(s.expiresAt);
});

Deno.test("Apple : remboursement (revocationDate) => revoque", async () => {
  const s = await stores.appleTransaction(await jws(c, { ...tx, revocationDate: Date.now() }));
  assert(s.revoked);
});

Deno.test("Apple : delai de grace prolonge la fin, renouvellement lu", async () => {
  const grace = Date.now() + 86400000 * 60;
  const s = await stores.appleTransaction(await jws(c, tx), { gracePeriodExpiresDate: grace, autoRenewStatus: 1 });
  assertEquals(new Date(s.expiresAt!).getTime(), grace);
  assertEquals(s.autoRenew, true);
});

Deno.test("Apple : signature modifiee refusee", async () => {
  const t = await jws(c, tx);
  const parts = t.split(".");
  const forged = b64url(new TextEncoder().encode(JSON.stringify({ ...tx, productId: "canalix_lifetime" })));
  await assertRejects(() => stores.verifyAppleJws(`${parts[0]}.${forged}.${parts[2]}`), Error, "bad_signature");
});

Deno.test("Apple : chaine d'une autre racine refusee", async () => {
  const other = await chain();
  await assertRejects(async () => stores.verifyAppleJws(await jws(other, tx)), Error, "untrusted_root");
});

Deno.test("Apple : mauvaise app ou produit inconnu refuses", async () => {
  await assertRejects(async () => stores.appleTransaction(await jws(c, { ...tx, bundleId: "com.autre.app" })), Error, "wrong_app");
  await assertRejects(async () => stores.appleTransaction(await jws(c, { ...tx, productId: "x" })), Error, "unknown_product");
});

Deno.test("Google : sans compte de service => store_not_configured", async () => {
  Deno.env.delete("GOOGLE_SERVICE_ACCOUNT");
  await assertRejects(() => stores.googlePurchase("canalix_monthly", "tok"), Error, "store_not_configured");
});
