// Tests V3.2 sur un vrai PostgreSQL : activation et transfert atomiques,
// suspension des teles clonees, limite de requetes quand la base refuse.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";
import { checkLimits } from "../../functions/_shared/ratelimit.ts";

const url = Deno.env.get("PGTEST_URL");
const t = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, ignore: !url, sanitizeOps: false, sanitizeResources: false, fn });
const db = (max = 20) => postgres(url!, { max, onnotice: () => {} });
let n = 0;
const mac = (p: string) => `02:${p}:00:00:${((++n) >> 8).toString(16).padStart(2, "0")}:${(n & 255).toString(16).padStart(2, "0")}`.toUpperCase();
async function device(sql: postgres.Sql, m: string, platform = "android") {
  await sql`insert into devices(mac, secret_hash, platform) values (${m}, 'h', ${platform}) on conflict do nothing`;
}
const monthsLeft = async (sql: postgres.Sql, m: string) => {
  const [{ v }] = await sql`select round(extract(epoch from (expires_at - now())) / 86400 / 30.4)::int as v from licenses where mac = ${m}`;
  return v;
};

t("admin_grant : 10 activations simultanees de 1 mois => 10 mois cumules, 10 lignes de journal", async () => {
  const sql = db(10);
  const m = mac("A1");
  await device(sql, m);
  const r = await Promise.allSettled(Array.from({ length: 10 }, () => sql`select admin_grant(${m}, 1, 'test', 'ip')`));
  assertEquals(r.filter((x) => x.status === "fulfilled").length, 10);
  assertEquals(await monthsLeft(sql, m), 10);
  const [{ c }] = await sql`select count(*)::int as c from admin_audit where action = 'grant' and target = ${m}`;
  assertEquals(c, 10);
  await sql.end();
});

t("admin_grant : abonnement payant actif (meme sans renouvellement) jamais remplace", async () => {
  const sql = db(2);
  for (const [source, renew] of [["stripe", true], ["stripe", false], ["apple", false], ["google", true]] as const) {
    const m = mac("A2");
    await device(sql, m);
    await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source)
      values (${m}, 'monthly', 'active', now() + interval '10 days', ${renew}, ${source})`;
    await assertRejects(() => sql`select admin_grant(${m}, 3, 'x', 'ip')`, Error, "already_subscribed");
    const [l] = await sql`select source, plan from licenses where mac = ${m}`;
    assertEquals(l.source, source);
    const [{ c }] = await sql`select count(*)::int as c from admin_audit where action = 'grant' and target = ${m}`;
    assertEquals(c, 0, "aucun journal sans activation");
  }
  await sql.end();
});

t("admin_grant : acces a vie jamais remplace ; appareil inconnu et duree invalide refuses", async () => {
  const sql = db(2);
  const m = mac("A3");
  await device(sql, m);
  await sql`select admin_grant(${m}, 0, 'vie', 'ip')`;
  await assertRejects(() => sql`select admin_grant(${m}, 1, 'x', 'ip')`, Error, "already_lifetime");
  await assertRejects(() => sql`select admin_grant('02:FF:FF:FF:FF:FE', 1, 'x', 'ip')`, Error, "unknown_device");
  await assertRejects(() => sql`select admin_grant(${m}, 2, 'x', 'ip')`, Error, "bad_duration");
  await sql.end();
});

t("admin_grant : acces offert expire => repart d'aujourd'hui", async () => {
  const sql = db(2);
  const m = mac("A4");
  await device(sql, m);
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source)
    values (${m}, 'monthly', 'active', now() - interval '40 days', false, 'gift')`;
  await sql`select admin_grant(${m}, 3, 'x', 'ip')`;
  assertEquals(await monthsLeft(sql, m), 3);
  await sql.end();
});

t("admin_grant et code cadeau en meme temps => les deux durees s'additionnent", async () => {
  const sql = db(4);
  const m = mac("A5");
  await device(sql, m);
  const code = "CANALIXG" + crypto.randomUUID().slice(0, 6).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 6, 1)`;
  await Promise.all([sql`select admin_grant(${m}, 1, 'x', 'ip')`, sql`select redeem_and_grant(${code}, ${m})`]);
  assertEquals(await monthsLeft(sql, m), 7);
  await sql.end();
});

t("code cadeau : abonnement Stripe annule mais encore actif => refuse (pas d'ecrasement)", async () => {
  const sql = db(2);
  const m = mac("A6");
  await device(sql, m);
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source, stripe_subscription_id)
    values (${m}, 'yearly', 'active', now() + interval '100 days', false, 'stripe', ${"sub_" + m})`;
  const code = "CANALIXS" + crypto.randomUUID().slice(0, 6).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 1, 5)`;
  await assertRejects(() => sql`select redeem_and_grant(${code}, ${m})`, Error, "already_subscribed");
  const [{ uses }] = await sql`select uses from promo_codes where code = ${code}`;
  assertEquals(uses, 0, "code non consomme");
  await sql.end();
});

t("admin_transfer : 10 transferts simultanes de la meme licence => un seul reussit", async () => {
  const sql = db(10);
  const from = mac("B1");
  await device(sql, from);
  await sql`select admin_grant(${from}, 12, 'x', 'ip')`;
  const targets = Array.from({ length: 10 }, () => mac("B2"));
  for (const d of targets) await device(sql, d);
  const r = await Promise.allSettled(targets.map((d) => sql`select admin_transfer(${from}, ${d}, 'ip')`));
  assertEquals(r.filter((x) => x.status === "fulfilled").length, 1);
  const [{ c }] = await sql`select count(*)::int as c from licenses where mac = any(${[from, ...targets]})`;
  assertEquals(c, 1, "jamais dupliquee");
  await sql.end();
});

t("admin_transfer : transferts croises simultanes => pas d'interblocage", async () => {
  const sql = db(4);
  const a = mac("B3"), b = mac("B3");
  await device(sql, a);
  await device(sql, b);
  await sql`select admin_grant(${a}, 1, 'x', 'ip')`;
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source) values (${b}, 'monthly', 'active', now() + interval '5 days', false, 'gift')`;
  const r = await Promise.allSettled([sql`select admin_transfer(${a}, ${b}, 'ip')`, sql`select admin_transfer(${b}, ${a}, 'ip')`]);
  // Les deux appareils ont un acces actif : les deux sont refuses (target_active), sans blocage.
  assert(r.every((x) => x.status === "rejected" && String(x.reason).includes("target_active")));
  const [{ c }] = await sql`select count(*)::int as c from licenses where mac in (${a}, ${b})`;
  assertEquals(c, 2);
  await sql.end();
});

t("admin_transfer : achat boutique refuse, licence expiree de la cible remplacee", async () => {
  const sql = db(2);
  const s = mac("B4"), d = mac("B4"), x = mac("B4");
  for (const m of [s, d, x]) await device(sql, m);
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source) values (${s}, 'monthly', 'active', now() + interval '5 days', true, 'apple')`;
  await assertRejects(() => sql`select admin_transfer(${s}, ${d}, 'ip')`, Error, "store_purchase");
  await sql`select admin_grant(${x}, 3, 'x', 'ip')`;
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source) values (${d}, 'monthly', 'expired', now() - interval '5 days', false, 'gift')`;
  const [{ r }] = await sql`select admin_transfer(${x}, ${d}, 'ip') as r`;
  assertEquals(r.source, "gift");
  assertEquals(await monthsLeft(sql, d), 3);
  await sql.end();
});

t("tele : 5e reseau en 24 h => suspendue, telephone jamais suspendu, levee par le portail", async () => {
  const sql = db(2);
  const tv = mac("C1"), phone = mac("C1");
  await device(sql, tv, "tizen");
  await device(sql, phone, "ios");
  for (let i = 0; i < 4; i++) {
    const [{ s }] = await sql`select note_device_network(${tv}, ${"net" + i}, 4) as s`;
    assertEquals(s, false);
  }
  const [{ s5 }] = await sql`select note_device_network(${tv}, 'net4', 4) as s5`;
  assertEquals(s5, true);
  const [{ again }] = await sql`select note_device_network(${tv}, 'net0', 4) as again`;
  assertEquals(again, true, "reste suspendue");
  for (let i = 0; i < 10; i++) {
    const [{ s }] = await sql`select note_device_network(${phone}, ${"p" + i}, 4) as s`;
    assertEquals(s, false);
  }
  await sql`select admin_unsuspend(${tv}, 'ip')`;
  const [{ after }] = await sql`select note_device_network(${tv}, 'net0', 4) as after`;
  assertEquals(after, false);
  const [{ c }] = await sql`select count(*)::int as c from admin_audit where target = ${tv} and action in ('suspend','unsuspend')`;
  assertEquals(c, 2);
  await sql.end();
});

t("tele : meme reseau 100 fois en meme temps => jamais suspendue", async () => {
  const sql = db(20);
  const tv = mac("C2");
  await device(sql, tv, "webos");
  const r = await Promise.all(Array.from({ length: 100 }, () => sql`select note_device_network(${tv}, 'home', 4) as s`));
  assert(r.every(([x]) => x.s === false));
  await sql.end();
});

t("limite : droit retire sur hit_rate_limit => indisponible (503), jamais permis", async () => {
  const sql = db(2);
  await sql`create role limited_test login`;
  await sql`grant usage on schema public to limited_test`;
  const lim = postgres(url!.replace("postgres@", "limited_test@"), { max: 1, onnotice: () => {} });
  const rpc = async (fn: string, a: Record<string, unknown>) => {
    try {
      const rows = await lim.unsafe(`select public.${fn}($1, $2, $3) as r`, [a.p_key as string, a.p_limit as number, a.p_window_seconds as number]);
      return { data: rows[0].r, error: null };
    } catch (e) {
      return { data: null, error: { message: String(e) } };
    }
  };
  assertEquals(await checkLimits(rpc, [{ key: "pg:x", limit: 5, windowSeconds: 60 }]), "unavailable");
  await lim.end();
  await sql`drop owned by limited_test`;
  await sql`drop role limited_test`;
  await sql.end();
});

t("limite : base arretee (port ferme) => indisponible", async () => {
  const dead = postgres("postgres://postgres@127.0.0.1:1/postgres", { max: 1, connect_timeout: 2, onnotice: () => {} });
  const rpc = async (fn: string, a: Record<string, unknown>) => {
    const rows = await dead.unsafe(`select public.${fn}($1, $2, $3) as r`, [a.p_key as string, a.p_limit as number, a.p_window_seconds as number]);
    return { data: rows[0].r, error: null };
  };
  assertEquals(await checkLimits(rpc, [{ key: "pg:y", limit: 5, windowSeconds: 60 }]), "unavailable");
  await dead.end({ timeout: 0 });
});
