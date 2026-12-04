// Administrateur unique (V3.2) : verification cote serveur de chaque appel.
import { assertEquals } from "jsr:@std/assert@1";
import { authorize, identify, jwtClaims, refusal, type AuthDeps } from "../functions/_shared/admin_auth.ts";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const now = () => Math.floor(Date.now() / 1000);
const jwt = (c: Record<string, unknown>) =>
  `${b64({ alg: "HS256" })}.${b64({ sub: ADMIN, session_id: "s-1", aal: "aal2", iat: now(), exp: now() + 3600, ...c })}.sig`;

function deps(o: { user?: Record<string, unknown> | null; throwUser?: boolean; rpc?: unknown; rpcError?: boolean; rpcThrow?: boolean } = {}) {
  const calls: Array<Record<string, unknown>> = [];
  const d: AuthDeps = {
    getUser: async () => {
      if (o.throwUser) throw new Error("auth down");
      if (o.user === null) return null;
      return { id: ADMIN, email: "proprio@exemple.ca", email_confirmed_at: "2026-12-01T00:00:00Z", ...(o.user ?? {}) } as never;
    },
    rpc: (_f, a) => {
      calls.push(a);
      if (o.rpcThrow) return Promise.reject(new Error("db down"));
      return Promise.resolve(o.rpcError ? { data: null, error: { message: "x" } } : { data: o.rpc ?? "ok", error: null });
    },
  };
  return { d, calls };
}

Deno.test("admin : compte autorise (UUID, courriel verifie, aal2, base 'ok') => acces", async () => {
  const { d, calls } = deps();
  const r = await authorize(d, jwt({}));
  assertEquals(r.ok, true);
  assertEquals(calls[0], { p_user_id: ADMIN, p_session_id: "s-1", p_iat: calls[0].p_iat });
});

Deno.test("admin : aucun jeton, jeton illisible, jeton refuse par Supabase Auth => 401", async () => {
  for (const [t, dd] of [["", deps()], ["abc", deps()], [jwt({}), deps({ user: null })]] as const) {
    const r = await authorize(dd.d, t);
    assertEquals(r.ok, false);
    if (!r.ok) assertEquals(refusal(r.reason).status, 401);
    assertEquals(dd.calls.length, 0, "la base n'est meme pas interrogee");
  }
});

Deno.test("admin : jeton fabrique (sub de l'admin) mais Supabase Auth dit autre compte => refuse", async () => {
  const { d, calls } = deps({ user: { id: OTHER } });
  const r = await authorize(d, jwt({ sub: ADMIN }));
  assertEquals(r.ok, false);
  assertEquals(calls.length, 0);
});

Deno.test("admin : autre compte (courriel verifie, aal2) => la base dit not_admin => 403 « Accès refusé. »", async () => {
  const { d } = deps({ user: { id: OTHER, email: "intrus@exemple.ca" }, rpc: "not_admin" });
  const r = await authorize(d, jwt({ sub: OTHER }));
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(refusal(r.reason), { status: 403, error: "Accès refusé." });
});

Deno.test("admin : role « admin » ajoute dans le jeton ou le profil => sans effet", async () => {
  const { d, calls } = deps({ user: { id: OTHER, app_metadata: { role: "admin" }, user_metadata: { role: "admin", email: "proprio@exemple.ca" } }, rpc: "not_admin" });
  const r = await authorize(d, jwt({ sub: OTHER, role: "admin", is_admin: true, app_metadata: { role: "admin" } }));
  assertEquals(r.ok, false);
  assertEquals(calls[0].p_user_id, OTHER, "seul l'UUID verifie est transmis a la base");
});

Deno.test("admin : mot de passe sans TOTP (aal1) => mfa_required, base non interrogee", async () => {
  const { d, calls } = deps();
  const r = await authorize(d, jwt({ aal: "aal1" }));
  assertEquals(r.ok, false);
  if (!r.ok) assertEquals(r.reason, "mfa_required");
  assertEquals(calls.length, 0);
});

Deno.test("admin : courriel non verifie => refuse", async () => {
  const { d } = deps({ user: { email_confirmed_at: null } });
  const r = await authorize(d, jwt({}));
  assertEquals(r.ok ? "" : r.reason, "email_not_verified");
});

Deno.test("admin : jeton expire, session revoquee => 401", async () => {
  const exp = await authorize(deps().d, jwt({ exp: now() - 10 }));
  assertEquals(exp.ok ? 0 : refusal(exp.reason).status, 401);
  const rev = await authorize(deps({ rpc: "session_revoked" }).d, jwt({}));
  assertEquals(rev.ok ? 0 : refusal(rev.reason).status, 401);
});

Deno.test("admin : Supabase Auth ou base en panne, reponse inattendue => 503, jamais d'acces", async () => {
  for (const o of [{ throwUser: true }, { rpcError: true }, { rpcThrow: true }, { rpc: true }, { rpc: 0 }, { rpc: "OK" }]) {
    const r = await authorize(deps(o).d, jwt({}));
    assertEquals(r.ok, false, JSON.stringify(o));
    if (!r.ok && !("rpc" in o)) assertEquals(refusal(r.reason).status, 503);
  }
});

Deno.test("admin : identify ne verifie que le jeton (utilise seulement pour l'initialisation)", async () => {
  assertEquals((await identify(deps().d, jwt({ aal: "aal1" }))).ok, true);
  assertEquals(jwtClaims("a.b.c"), null);
});

Deno.test("code : chaque action passe par authorize, plus aucun mot de passe partage", async () => {
  const src = await Deno.readTextFile(new URL("../functions/admin/index.ts", import.meta.url));
  const authAt = src.indexOf("const auth = await authorize(deps, jwt)");
  const switchAt = src.indexOf("switch (action)");
  assertEquals(authAt > 0 && authAt < switchAt, true);
  // Seule « initialize » est traitee avant, et elle exige le compte prevu.
  assertEquals(src.slice(0, authAt).match(/action === "/g)?.length, 1);
  for (const gone of ["ADMIN_PASSWORD", 'case "login"', "x-admin-session", "newSession"]) {
    assertEquals(src.includes(gone), false, gone);
  }
});
