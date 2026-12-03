// Tests V3.2 : limite de requetes sans contournement (base indisponible).
import { assertEquals } from "jsr:@std/assert@1";

Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key-0123456789");
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:1"); // aucune base : connexion refusee
Deno.env.set("LICENSE_ED25519_PRIVATE_KEY", "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA");
const { checkLimits } = await import("../functions/_shared/ratelimit.ts");
const { db } = await import("../functions/_shared/common.ts");

const L = [{ key: "a", limit: 1, windowSeconds: 60 }, { key: "b", limit: 1, windowSeconds: 60 }];
const fake = (answers: Array<{ data: unknown; error: { message: string } | null } | Error>) => {
  const calls: string[] = [];
  const rpc = (_f: string, a: Record<string, unknown>) => {
    calls.push(String(a.p_key));
    const r = answers.shift()!;
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  };
  return { rpc, calls };
};

Deno.test("limite : true partout = permis", async () => {
  const f = fake([{ data: true, error: null }, { data: true, error: null }]);
  assertEquals(await checkLimits(f.rpc, L), "ok");
  assertEquals(f.calls, ["a", "b"]);
});

Deno.test("limite : false = refus 429, la suite n'est pas comptee", async () => {
  const f = fake([{ data: false, error: null }]);
  assertEquals(await checkLimits(f.rpc, L), "limited");
  assertEquals(f.calls, ["a"]);
});

Deno.test("limite : erreur SQL = indisponible (jamais une autorisation)", async () => {
  const f = fake([{ data: null, error: { message: "relation rate_limits does not exist" } }]);
  assertEquals(await checkLimits(f.rpc, L), "unavailable");
});

Deno.test("limite : erreur SQL sur la 2e limite = indisponible", async () => {
  const f = fake([{ data: true, error: null }, { data: true, error: { message: "timeout" } }]);
  assertEquals(await checkLimits(f.rpc, L), "unavailable");
});

Deno.test("limite : exception reseau = indisponible", async () => {
  const f = fake([new Error("connection refused")]);
  assertEquals(await checkLimits(f.rpc, L), "unavailable");
});

Deno.test("limite : reponse inattendue (null, chaine, nombre) = indisponible", async () => {
  for (const data of [null, "true", 1, undefined, {}]) {
    const f = fake([{ data, error: null }]);
    assertEquals(await checkLimits(f.rpc, L), "unavailable", String(data));
  }
});

Deno.test("limite : vrai client Supabase sans base joignable = indisponible", async () => {
  const r = await checkLimits((f, a) => db.rpc(f, a), [{ key: "x", limit: 5, windowSeconds: 60 }]);
  assertEquals(r, "unavailable");
});

Deno.test("limite : le journal ne contient ni cle ni message brut", async () => {
  const logs: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => logs.push(a.join(" "));
  try {
    const f = fake([{ data: null, error: { message: "password=secret host=db.internal" } }]);
    await checkLimits(f.rpc, [{ key: "lic:ip:abcdef123456", limit: 1, windowSeconds: 60 }]);
  } finally {
    console.error = orig;
  }
  assertEquals(logs.length, 1);
  assertEquals(logs.some((l) => l.includes("secret") || l.includes("abcdef123456") || l.includes("db.internal")), false);
});

Deno.test("code : plus aucune autorisation sur erreur dans license et admin", async () => {
  for (const f of ["license", "admin"]) {
    const src = await Deno.readTextFile(new URL(`../functions/${f}/index.ts`, import.meta.url));
    assertEquals(src.includes("return true; // la base"), false, f);
    assertEquals(src.includes("!error && ok !== true"), false, f);
    assertEquals(src.includes('lim === "unavailable"'), true, f);
  }
});
