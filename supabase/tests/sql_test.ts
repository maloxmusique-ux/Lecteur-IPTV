// Migrations et fonction redeem_code sur une vraie base PostgreSQL (PGlite).
// PGlite n'a qu'une connexion : la concurrence reelle n'est pas testee ici,
// mais l'unicite (code, appareil) et la limite d'utilisations le sont.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const dir = new URL("../migrations/", import.meta.url);
const files = [...Deno.readDirSync(dir)].map((f) => f.name).filter((n) => n.endsWith(".sql")).sort();

async function fresh() {
  const db = new PGlite();
  // Roles fournis par Supabase.
  await db.exec(`create role anon; create role authenticated; create role service_role;`);
  for (const f of files) await db.exec(await Deno.readTextFile(new URL(f, dir)));
  await db.exec(`insert into devices(mac, secret_hash) values ('02:00:00:00:00:01','h'),('02:00:00:00:00:02','h'),('02:00:00:00:00:03','h');`);
  return db;
}

Deno.test("migrations : s'appliquent sur une base vide, et une 2e fois sans erreur", async () => {
  const db = await fresh();
  for (const f of files) await db.exec(await Deno.readTextFile(new URL(f, dir)));
  const r = await db.query<{ n: number }>(`select count(*)::int n from information_schema.tables where table_schema='public'`);
  assertEquals(r.rows[0].n >= 12, true);
});

Deno.test("redeem_code : utilisations limitees, une fois par appareil, code desactive refuse", async () => {
  const db = await fresh();
  await db.exec(`insert into promo_codes(code, months, max_uses) values ('CANALIXAAAA2222', 3, 2), ('CANALIXOFF', 1, 5);
                 update promo_codes set disabled = true where code = 'CANALIXOFF';`);
  const r = await db.query<{ m: number }>(`select redeem_code('CANALIXAAAA2222','02:00:00:00:00:01') m`);
  assertEquals(r.rows[0].m, 3);
  await assertRejects(() => db.query(`select redeem_code('CANALIXAAAA2222','02:00:00:00:00:01')`), Error, "already_redeemed");
  await db.query(`select redeem_code('CANALIXAAAA2222','02:00:00:00:00:02')`);
  await assertRejects(() => db.query(`select redeem_code('CANALIXAAAA2222','02:00:00:00:00:03')`), Error, "used");
  await assertRejects(() => db.query(`select redeem_code('CANALIXOFF','02:00:00:00:00:03')`), Error, "invalid_code");
  await assertRejects(() => db.query(`select redeem_code('NOPE','02:00:00:00:00:03')`), Error, "invalid_code");
  const u = await db.query<{ uses: number }>(`select uses from promo_codes where code='CANALIXAAAA2222'`);
  assertEquals(u.rows[0].uses, 2);
  // L'echec « used » n'a pas laisse de trace d'utilisation.
  const red = await db.query<{ n: number }>(`select count(*)::int n from redemptions where mac='02:00:00:00:00:03'`);
  assertEquals(red.rows[0].n, 0);
});

Deno.test("droits : anon et authenticated ne lisent aucune table", async () => {
  const db = await fresh();
  const r = await db.query<{ n: number }>(
    `select count(*)::int n from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')`,
  );
  assertEquals(r.rows[0].n, 0);
  const f = await db.query<{ ok: boolean }>(`select has_function_privilege('anon','public.redeem_code(text,text)','execute') ok`);
  assertEquals(f.rows[0].ok, false);
});

Deno.test("suppression d'un appareil : achats boutique detaches, pas effaces", async () => {
  const db = await fresh();
  await db.exec(`insert into store_purchases(id, store, product_id, plan, mac) values ('apple:1','apple','canalix_yearly','yearly','02:00:00:00:00:01');
                 delete from devices where mac='02:00:00:00:00:01';`);
  const r = await db.query<{ mac: string | null }>(`select mac from store_purchases where id='apple:1'`);
  assertEquals(r.rows[0].mac, null);
});
