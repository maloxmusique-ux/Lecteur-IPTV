// Tests V3 : adresse IP non falsifiable, rotation de cle, TOTP non reutilisable,
// sessions revoquees, grace des abonnements en retard, prix.
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key-0123456789");
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:1");
Deno.env.set("LICENSE_ED25519_PRIVATE_KEY", "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA");
const sec = await import("../functions/_shared/security.ts");

Deno.test("IP : le 1er element de x-forwarded-for (fixe par le client) est ignore", () => {
  const spoofed = new Request("https://x", { headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.9" } });
  assertEquals(sec.clientIp(spoofed), "198.51.100.9");
  const cf = new Request("https://x", { headers: { "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "1.2.3.4" } });
  assertEquals(sec.clientIp(cf), "203.0.113.5");
  const real = new Request("https://x", { headers: { "x-real-ip": "203.0.113.6", "x-forwarded-for": "9.9.9.9" } });
  assertEquals(sec.clientIp(real), "203.0.113.6");
});

Deno.test("IP : changer l'adresse falsifiee ne change pas l'empreinte", async () => {
  const a = await sec.ipHash(new Request("https://x", { headers: { "x-forwarded-for": "1.1.1.1, 198.51.100.9" } }));
  const b = await sec.ipHash(new Request("https://x", { headers: { "x-forwarded-for": "2.2.2.2, 198.51.100.9" } }));
  assertEquals(a, b);
});

Deno.test("licence : identifiant de cle (k) inclus et signe", async () => {
  const t = await sec.signLicense({ d: "02:00:00:00:00:01", s: "active" });
  const body = JSON.parse(new TextDecoder().decode(sec.fromB64url(t.split(".")[0])));
  assertEquals(body.k, await sec.licenseKeyId());
  assertEquals(body.k.length, 8);
});

Deno.test("cle privee : utilisee, cle publique correspondante", async () => {
  const pub = await sec.licensePublicKey();
  const t = await sec.signLicense({ d: "x" });
  const [b, sg] = t.split(".");
  const key = await crypto.subtle.importKey("raw", sec.fromB64url(pub), { name: "Ed25519" }, false, ["verify"]);
  assert(await crypto.subtle.verify("Ed25519", key, sec.fromB64url(sg), new TextEncoder().encode(b)));
});

// Chaque cas charge une nouvelle instance du module (la cle est gardee en memoire).
async function withKey(env: Record<string, string | undefined>, tag: string) {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    saved[k] = Deno.env.get(k);
    if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
  }
  try {
    const m = await import(`../functions/_shared/security.ts?${tag}`);
    try {
      await m.signLicense({ d: "x" });
      return "ok";
    } catch (e) {
      assert(e instanceof m.LicenseKeyError, "erreur explicite attendue");
      return (e as Error).message;
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v);
  }
}

Deno.test("cle privee absente : refus explicite, AUCUN secours par la cle service_role", async () => {
  assertEquals(await withKey({ LICENSE_ED25519_PRIVATE_KEY: undefined }, "absente"), "license_key_missing");
  assertEquals(await withKey({ LICENSE_ED25519_PRIVATE_KEY: "" }, "vide"), "license_key_missing");
});

Deno.test("cle privee invalide : refus explicite, la cle n'apparait pas dans l'erreur", async () => {
  const bad = "trop-court-et-secret";
  const msg = await withKey({ LICENSE_ED25519_PRIVATE_KEY: bad }, "invalide");
  assertEquals(msg, "license_key_invalid");
  assert(!msg.includes(bad));
  assertEquals(await withKey({ LICENSE_ED25519_PRIVATE_KEY: "!!!pas du base64!!!" }, "illisible"), "license_key_invalid");
});

Deno.test("cle publique attendue differente : refus (erreur de copie detectee)", async () => {
  assertEquals(await withKey({ LICENSE_ED25519_PUBLIC_KEY: "A".repeat(43) }, "mauvaise-pub"), "license_key_mismatch");
  const pub = await sec.licensePublicKey();
  assertEquals(await withKey({ LICENSE_ED25519_PUBLIC_KEY: pub }, "bonne-pub"), "ok");
});

Deno.test("TOTP : le pas de temps est renvoye (pour refuser un 2e usage)", async () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assertEquals(await sec.totpStep(secret, "287082", 59_000), 1);
  assertEquals(await sec.totpStep(secret, "000000", 59_000), null);
});

Deno.test("session : refusee si ouverte avant une deconnexion generale", async () => {
  const t = await sec.newSession("aaaaaaaaaaaaaaaaaaaa");
  assert(await sec.checkSession(t, "aaaaaaaaaaaaaaaaaaaa", Date.now() - 60_000));
  assert(!(await sec.checkSession(t, "aaaaaaaaaaaaaaaaaaaa", Date.now() + 1)));
});

Deno.test("abonnement en retard : grace fixe de 3 jours, meme si Stripe relance", async () => {
  const common = await import("../functions/_shared/common.ts");
  const start = "2026-12-01T00:00:00.000Z";
  // Sans date payee connue : 3 jours apres le debut de la periode impayee,
  // quelle que soit l'heure de la relance.
  assertEquals(common.graceEnd(null, start, Date.parse("2026-12-02T00:00:00Z")), "2026-12-04T00:00:00.000Z");
  assertEquals(common.graceEnd(null, start, Date.parse("2026-12-20T00:00:00Z")), "2026-12-04T00:00:00.000Z");
  assertEquals(common.graceEnd("2026-11-30T00:00:00.000Z", start), "2026-12-03T00:00:00.000Z");
});

Deno.test("prix : identiques a ceux de l'app (2,99 7,99 12,99 19,99 199,00)", async () => {
  const common = await import("../functions/_shared/common.ts");
  assertEquals(common.PLAN_CENTS, { monthly: 299, quarterly: 799, semiannual: 1299, yearly: 1999, lifetime: 19900 });
  const dart = await Deno.readTextFile(new URL("../../lib/config/brand.dart", import.meta.url));
  for (const [plan, cents] of Object.entries(common.PLAN_CENTS)) {
    assert(new RegExp(`${plan}\\(\\d+, ${cents}\\)`).test(dart), `${plan} ${cents} absent de brand.dart`);
  }
  const tv = await Deno.readTextFile(new URL("../../tv/js/app.js", import.meta.url));
  for (const [plan, cents] of Object.entries(common.PLAN_CENTS)) {
    assert(tv.includes(`['${plan}', ${cents},`), `${plan} ${cents} absent de tv/js/app.js`);
  }
});

Deno.test("prix Stripe : l'acces a vie doit etre facture 199,00 $ CAD, paiement unique", async () => {
  const { priceProblem } = await import("../functions/_shared/common.ts");
  assertEquals(priceProblem("lifetime", { currency: "cad", unit_amount: 19900, recurring: null }), null);
  // Ancien prix encore configure : vente refusee (prix affiche != prix facture).
  assert(priceProblem("lifetime", { currency: "cad", unit_amount: 3999, recurring: null })?.includes("3999"));
  assert(priceProblem("lifetime", { currency: "usd", unit_amount: 19900, recurring: null })?.includes("devise"));
  assert(priceProblem("lifetime", { currency: "cad", unit_amount: 19900, recurring: { interval: "month", interval_count: 1 } }));
  assert(priceProblem("lifetime", { currency: "cad", unit_amount: 19900, recurring: null, active: false })?.includes("archive"));
  // Les autres forfaits ne changent pas.
  assertEquals(priceProblem("monthly", { currency: "cad", unit_amount: 299, recurring: { interval: "month", interval_count: 1 } }), null);
  assertEquals(priceProblem("yearly", { currency: "cad", unit_amount: 1999, recurring: { interval: "year", interval_count: 1 } }), null);
  assert(priceProblem("yearly", { currency: "cad", unit_amount: 1999, recurring: { interval: "month", interval_count: 1 } }));
});

Deno.test("remboursement : un ancien paiement mensuel ne retire jamais un acces a vie", async () => {
  const { chargeRevokes } = await import("../functions/_shared/common.ts");
  assertEquals(chargeRevokes("lifetime", "lifetime"), "revoke"); // l'achat a vie lui-meme
  assertEquals(chargeRevokes("lifetime", "monthly"), "keep");
  assertEquals(chargeRevokes("lifetime", null), "review"); // examine par l'administrateur
  assertEquals(chargeRevokes("monthly", "monthly"), "revoke");
  assertEquals(chargeRevokes("yearly", null), "revoke");
});

Deno.test("essai : iPhone et iPad = essai de l'App Store seulement, pas d'essai serveur", async () => {
  const { serverTrial } = await import("../functions/_shared/common.ts");
  assertEquals(serverTrial("ios"), false);
  assertEquals(serverTrial("iOS"), false);
  assertEquals(serverTrial("web"), false); // site web : acces par code seulement
  for (const p of ["android", "macos", "windows", "tizen", "webos", "linux", ""]) assertEquals(serverTrial(p), true, p);
});
