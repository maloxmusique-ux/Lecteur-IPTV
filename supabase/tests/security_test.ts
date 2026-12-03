// Tests des outils de securite (deno test -A supabase/tests).
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key-0123456789");
// Cle de TEST (graine 1..32), jamais une cle de production.
Deno.env.set("LICENSE_ED25519_PRIVATE_KEY", "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA");
const sec = await import("../functions/_shared/security.ts");

Deno.test("licence signee : verifiable avec la cle publique, falsification refusee", async () => {
  const token = await sec.signLicense({ d: "02:00:00:00:00:01", s: "active", e: null });
  const [body, sig] = token.split(".");
  const pub = await crypto.subtle.importKey("raw", sec.fromB64url(await sec.licensePublicKey()), { name: "Ed25519" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("Ed25519", pub, sec.fromB64url(sig), new TextEncoder().encode(body));
  assert(ok);
  const forged = sec.b64url(new TextEncoder().encode(JSON.stringify({ d: "02:00:00:00:00:01", s: "active", e: null, x: 1 })));
  assert(!(await crypto.subtle.verify("Ed25519", pub, sec.fromB64url(sig), new TextEncoder().encode(forged))));
});

Deno.test("cle de licence stable (derivee de la cle serveur)", async () => {
  assertEquals((await sec.licensePublicKey()).length, 43);
});

Deno.test("session portail : valide, puis refusee si modifiee ou si le mot de passe change", async () => {
  const t = await sec.newSession("aaaaaaaaaaaaaaaaaaaa");
  assert(await sec.checkSession(t, "aaaaaaaaaaaaaaaaaaaa"));
  assert(!(await sec.checkSession(t, "bbbbbbbbbbbbbbbbbbbb")));
  const [b, s] = t.split(".");
  assert(!(await sec.checkSession(`${b}x.${s}`, "aaaaaaaaaaaaaaaaaaaa")));
  assert(!(await sec.checkSession("", "aaaaaaaaaaaaaaaaaaaa")));
  const expired = await sec.newSession("aaaaaaaaaaaaaaaaaaaa", -1);
  assert(!(await sec.checkSession(expired, "aaaaaaaaaaaaaaaaaaaa")));
});

Deno.test("TOTP : vecteur RFC 6238 (T=59 s) et derive de +-30 s", async () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"
  assert(await sec.totpOk(secret, "287082", 59_000));
  assert(await sec.totpOk(secret, "287082", 59_000 + 30_000));
  assert(!(await sec.totpOk(secret, "287082", 59_000 + 120_000)));
  assert(!(await sec.totpOk(secret, "28708", 59_000)));
});

Deno.test("empreinte IP : jamais l'adresse en clair", async () => {
  const h = await sec.ipHash(new Request("https://x", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } }));
  assertEquals(h.length, 32);
  assert(!h.includes("203"));
  // V3 : l'adresse retenue est la derniere (ajoutee par le proxy), pas la 1re (fixee par le client).
  const h2 = await sec.ipHash(new Request("https://x", { headers: { "x-forwarded-for": "10.0.0.1" } }));
  assertEquals(h, h2);
});
