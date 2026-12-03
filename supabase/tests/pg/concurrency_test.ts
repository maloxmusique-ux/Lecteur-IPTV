// Tests sur un vrai PostgreSQL avec plusieurs connexions simultanees.
// Lances par tool/test_db.sh (PGTEST_URL). Ignores sans base.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";

const url = Deno.env.get("PGTEST_URL");
const t = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, ignore: !url, sanitizeOps: false, sanitizeResources: false, fn });

function db(max = 20) {
  return postgres(url!, { max, onnotice: () => {} });
}

async function device(sql: postgres.Sql, mac: string) {
  await sql`insert into devices(mac, secret_hash) values (${mac}, 'h') on conflict do nothing`;
}

t("codes : 50 appareils en meme temps sur un code a 10 places => exactement 10", async () => {
  const sql = db(50);
  const code = "CANALIXCONC" + crypto.randomUUID().slice(0, 6).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 3, 10)`;
  const macs = Array.from({ length: 50 }, (_, i) => `02:C0:00:00:${(i >> 8).toString(16).padStart(2, "0")}:${(i & 255).toString(16).padStart(2, "0")}`.toUpperCase());
  for (const m of macs) await device(sql, m);
  const results = await Promise.allSettled(macs.map((m) => sql`select redeem_and_grant(${code}, ${m}) as m`));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  assertEquals(ok, 10);
  const [{ uses }] = await sql`select uses from promo_codes where code = ${code}`;
  assertEquals(uses, 10);
  const [{ n }] = await sql`select count(*)::int as n from licenses where note = ${"Code " + code}`;
  assertEquals(n, 10, "une licence par utilisation, pas plus");
  const fails = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason));
  assert(fails.every((f) => f.includes("used")), "les refus disent « used »");
  await sql.end();
});

t("codes : le meme appareil 20 fois en meme temps => une seule utilisation", async () => {
  const sql = db(20);
  const code = "CANALIXDBL" + crypto.randomUUID().slice(0, 6).toUpperCase();
  const mac = "02:D0:00:00:00:01";
  await device(sql, mac);
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 1, 100)`;
  const r = await Promise.allSettled(Array.from({ length: 20 }, () => sql`select redeem_and_grant(${code}, ${mac})`));
  assertEquals(r.filter((x) => x.status === "fulfilled").length, 1);
  const [{ uses }] = await sql`select uses from promo_codes where code = ${code}`;
  assertEquals(uses, 1);
  await sql.end();
});

t("codes : deux codes simultanes pour un appareil => les durees s'additionnent", async () => {
  const sql = db(5);
  const mac = "02:D0:00:00:00:02";
  await device(sql, mac);
  const a = "CANALIXA" + crypto.randomUUID().slice(0, 6).toUpperCase();
  const b = "CANALIXB" + crypto.randomUUID().slice(0, 6).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${a}, 1, 1), (${b}, 3, 1)`;
  await Promise.all([sql`select redeem_and_grant(${a}, ${mac})`, sql`select redeem_and_grant(${b}, ${mac})`]);
  const [{ months }] = await sql`select round(extract(epoch from (expires_at - now())) / 86400 / 30.4)::int as months from licenses where mac = ${mac}`;
  assertEquals(months, 4);
  await sql.end();
});

t("codes : si l'activation echoue, le code reste disponible", async () => {
  const sql = db(2);
  const code = "CANALIXFAIL" + crypto.randomUUID().slice(0, 4).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 1, 1)`;
  // Appareil inconnu : echec avant toute ecriture.
  await assertRejects(() => sql`select redeem_and_grant(${code}, '02:FF:FF:FF:FF:FF')`, Error, "unknown_device");
  // Echec en plein milieu (ecriture de la licence refusee par un declencheur) : tout est annule.
  const mac = "02:D0:00:00:00:03";
  await device(sql, mac);
  await sql`create or replace function pg_temp_fail() returns trigger language plpgsql as $$ begin raise exception 'panne simulee'; end $$`;
  await sql`create trigger t_fail before insert or update on licenses for each row execute function pg_temp_fail()`;
  try {
    await assertRejects(() => sql`select redeem_and_grant(${code}, ${mac})`, Error, "panne simulee");
  } finally {
    await sql`drop trigger t_fail on licenses`;
  }
  const [{ uses }] = await sql`select uses from promo_codes where code = ${code}`;
  assertEquals(uses, 0, "le code n'a pas ete consomme");
  const [{ n }] = await sql`select count(*)::int as n from redemptions where code = ${code}`;
  assertEquals(n, 0);
  // Et il fonctionne ensuite.
  await sql`select redeem_and_grant(${code}, ${mac})`;
  await sql.end();
});

t("codes : abonnement payant ou a vie => refuse, code intact", async () => {
  const sql = db(2);
  const code = "CANALIXPAID" + crypto.randomUUID().slice(0, 4).toUpperCase();
  await sql`insert into promo_codes(code, months, max_uses) values (${code}, 1, 5)`;
  const m1 = "02:D0:00:00:00:04", m2 = "02:D0:00:00:00:05";
  await device(sql, m1); await device(sql, m2);
  await sql`insert into licenses(mac, plan, status, expires_at, auto_renew, source) values
    (${m1}, 'monthly', 'active', now() + interval '10 days', true, 'stripe'),
    (${m2}, 'lifetime', 'active', null, false, 'stripe')`;
  await assertRejects(() => sql`select redeem_and_grant(${code}, ${m1})`, Error, "already_subscribed");
  await assertRejects(() => sql`select redeem_and_grant(${code}, ${m2})`, Error, "already_lifetime");
  const [{ uses }] = await sql`select uses from promo_codes where code = ${code}`;
  assertEquals(uses, 0);
  await sql.end();
});

t("limite de requetes : 200 appels simultanes, limite 50 => exactement 50 permis", async () => {
  const sql = db(40);
  const key = "test:" + crypto.randomUUID();
  const r = await Promise.all(Array.from({ length: 200 }, () => sql`select hit_rate_limit(${key}, 50, 60) as ok`));
  assertEquals(r.filter((x) => x[0].ok).length, 50);
  await sql.end();
});

t("Stripe : le meme evenement livre 10 fois en meme temps n'est reserve qu'une fois", async () => {
  const sql = db(10);
  const id = "evt_" + crypto.randomUUID();
  const r = await Promise.allSettled(Array.from({ length: 10 }, () => sql`insert into stripe_events(id, type) values (${id}, 'x')`));
  assertEquals(r.filter((x) => x.status === "fulfilled").length, 1);
  const dup = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
  assertEquals(dup.reason.code, "23505", "le code d'erreur attendu par le webhook");
  await sql.end();
});

t("statistiques : vues agregees coherentes", async () => {
  const sql = db(2);
  const [s] = await sql`select * from admin_stats`;
  const [{ n }] = await sql`select count(*)::int as n from devices`;
  assertEquals(Number(s.devices), n);
  const [rev] = await sql`select * from admin_revenue`;
  assert(Number(rev.total) >= 0);
  const plats = await sql`select * from admin_platforms`;
  assertEquals(plats.reduce((a: number, p) => a + Number(p.devices), 0), n);
  // Aucun droit pour les roles publics.
  const [{ ok }] = await sql`select has_table_privilege('anon', 'public.admin_stats', 'select') as ok`;
  assertEquals(ok, false);
  const [{ ok: f }] = await sql`select has_function_privilege('anon', 'public.redeem_and_grant(text,text)', 'execute') as ok`;
  assertEquals(f, false);
  await sql.end();
});
