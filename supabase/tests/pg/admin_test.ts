// Administrateur unique (V3.2) sur un vrai PostgreSQL : initialisation une
// seule fois, autorisation par UUID + MFA + session, recuperation reservee au
// proprietaire, aucune ecriture possible par les roles de l'app.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";

const url = Deno.env.get("PGTEST_URL");
const t = (name: string, fn: () => Promise<void>) =>
  Deno.test({ name, ignore: !url, sanitizeOps: false, sanitizeResources: false, fn });
const db = (max = 10) => postgres(url!, { max, onnotice: () => {} });
const uuid = () => crypto.randomUUID();

/** Cree un compte Supabase Auth imite : courriel verifie ou non, TOTP ou non, session aal1/aal2. */
async function account(sql: postgres.Sql, email: string, o: { verified?: boolean; totp?: boolean; aal?: string } = {}) {
  const id = uuid(), session = uuid();
  await sql`insert into auth.users(id, email, email_confirmed_at) values (${id}, ${email}, ${o.verified === false ? null : new Date()})`;
  if (o.totp !== false) await sql`insert into auth.mfa_factors(id, user_id, factor_type, status) values (${uuid()}, ${id}, 'totp', 'verified')`;
  await sql`insert into auth.sessions(id, user_id, aal) values (${session}, ${id}, ${o.aal ?? "aal2"})`;
  return { id, session, email };
}
const iat = () => Math.floor(Date.now() / 1000);
async function reset(sql: postgres.Sql) {
  await sql.begin(async (tx) => {
    await tx`select set_config('canalix.admin_recovery', 'on', true)`;
    await tx`delete from admin_identity`;
  });
  await sql`delete from admin_state where key = 'revoked_before'`;
}

t("admin : initialisation unique, 2e initialisation refusee (meme compte ou autre)", async () => {
  const sql = db();
  await reset(sql);
  const me = await account(sql, "proprio@exemple.ca");
  const [{ r }] = await sql`select admin_initialize(${me.id}, 'Proprio@Exemple.ca ', ${me.session}, 'ip') as r`;
  assertEquals(r.initialized, true);
  await assertRejects(() => sql`select admin_initialize(${me.id}, ${me.email}, ${me.session}, 'ip')`, Error, "already_initialized");
  const other = await account(sql, "autre@exemple.ca");
  await assertRejects(() => sql`select admin_initialize(${other.id}, ${other.email}, ${other.session}, 'ip')`, Error, "already_initialized");
  const [{ c }] = await sql`select count(*)::int as c from admin_identity`;
  assertEquals(c, 1);
  await sql.end();
});

t("admin : 10 initialisations simultanees de comptes differents => une seule reussit", async () => {
  const sql = db(10);
  await reset(sql);
  const accts = await Promise.all(Array.from({ length: 10 }, (_, i) => account(sql, `c${i}@exemple.ca`)));
  const r = await Promise.allSettled(accts.map((a) => sql`select admin_initialize(${a.id}, ${a.email}, ${a.session}, 'ip')`));
  assertEquals(r.filter((x) => x.status === "fulfilled").length, 1);
  const [{ c }] = await sql`select count(*)::int as c from admin_identity`;
  assertEquals(c, 1);
  await sql.end();
});

t("admin : initialisation refusee sans courriel verifie, sans TOTP, avec session aal1, ou courriel different", async () => {
  const sql = db();
  await reset(sql);
  const a = await account(sql, "a@exemple.ca", { verified: false });
  await assertRejects(() => sql`select admin_initialize(${a.id}, ${a.email}, ${a.session}, 'ip')`, Error, "email_not_verified");
  const b = await account(sql, "b@exemple.ca", { totp: false });
  await assertRejects(() => sql`select admin_initialize(${b.id}, ${b.email}, ${b.session}, 'ip')`, Error, "mfa_required");
  const c = await account(sql, "c@exemple.ca", { aal: "aal1" });
  await assertRejects(() => sql`select admin_initialize(${c.id}, ${c.email}, ${c.session}, 'ip')`, Error, "mfa_session_required");
  const d = await account(sql, "d@exemple.ca");
  await assertRejects(() => sql`select admin_initialize(${d.id}, 'proprio@exemple.ca', ${d.session}, 'ip')`, Error, "email_mismatch");
  const [{ n }] = await sql`select count(*)::int as n from admin_identity`;
  assertEquals(n, 0);
  await sql.end();
});

t("admin : autorisation par UUID, session aal2 ouverte, non revoquee", async () => {
  const sql = db();
  await reset(sql);
  const me = await account(sql, "proprio@exemple.ca");
  const [{ before }] = await sql`select admin_authorize(${me.id}, ${me.session}, ${iat()}) as before`;
  assertEquals(before, "not_initialized");
  await sql`select admin_initialize(${me.id}, ${me.email}, ${me.session}, 'ip')`;
  const ok = async (u: string, s: string, i = iat()) => (await sql`select admin_authorize(${u}, ${s}, ${i}) as r`)[0].r;
  assertEquals(await ok(me.id, me.session), "ok");
  // Autre compte, meme avec courriel verifie, TOTP et session aal2.
  const other = await account(sql, "intrus@exemple.ca");
  assertEquals(await ok(other.id, other.session), "not_admin");
  // Compte qui ecrit le courriel de l'administrateur dans son profil : refuse (UUID).
  const fake = await account(sql, "proprio@exemple.ca");
  assertEquals(await ok(fake.id, fake.session), "not_admin");
  // Session aal1 (mot de passe seul) du vrai compte.
  const s1 = uuid();
  await sql`insert into auth.sessions(id, user_id, aal) values (${s1}, ${me.id}, 'aal1')`;
  assertEquals(await ok(me.id, s1), "mfa_required");
  // Session fermee chez Supabase Auth (deconnexion globale) : refusee.
  await sql`delete from auth.sessions where id = ${me.session}`;
  assertEquals(await ok(me.id, me.session), "session_revoked");
  await sql.end();
});

t("admin : « Se deconnecter partout » refuse les jetons emis avant", async () => {
  const sql = db();
  await reset(sql);
  const me = await account(sql, "proprio@exemple.ca");
  await sql`select admin_initialize(${me.id}, ${me.email}, ${me.session}, 'ip')`;
  const old = iat() - 60;
  await sql`insert into admin_state(key, value) values ('revoked_before', to_jsonb(${Date.now()}::bigint))
            on conflict (key) do update set value = excluded.value`;
  const [{ r }] = await sql`select admin_authorize(${me.id}, ${me.session}, ${old}) as r`;
  assertEquals(r, "session_revoked");
  const [{ r2 }] = await sql`select admin_authorize(${me.id}, ${me.session}, ${iat() + 5}) as r2`;
  assertEquals(r2, "ok");
  await sql.end();
});

t("admin : identite non modifiable (update, delete), meme par service_role ; aucun acces anon/authenticated", async () => {
  const sql = db();
  await reset(sql);
  const me = await account(sql, "proprio@exemple.ca");
  await sql`select admin_initialize(${me.id}, ${me.email}, ${me.session}, 'ip')`;
  const intrus = uuid();
  await assertRejects(() => sql`update admin_identity set user_id = ${intrus}`, Error, "admin_identity_locked");
  await assertRejects(() => sql`delete from admin_identity`, Error, "admin_identity_locked");
  for (const role of ["service_role", "authenticated", "anon"]) {
    await assertRejects(() => sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      await tx`insert into admin_identity(singleton, user_id, email) values (true, ${intrus}, 'x@x.ca')`;
    }), Error, "permission denied", role);
    await assertRejects(() => sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      await tx`update admin_identity set user_id = ${intrus}`;
    }), Error, "permission denied", role);
  }
  for (const role of ["authenticated", "anon"]) {
    await assertRejects(() => sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      await tx`select * from admin_identity`;
    }), Error, "permission denied", role);
    await assertRejects(() => sql.begin(async (tx) => {
      await tx.unsafe(`set local role ${role}`);
      await tx`select admin_initialize(${intrus}, 'x@x.ca', ${intrus}, 'ip')`;
    }), Error, "permission denied", role);
  }
  // Les fonctions des abonnes ne donnent pas non plus de droit d'admin.
  await assertRejects(() => sql.begin(async (tx) => {
    await tx.unsafe(`set local role authenticated`);
    await tx`select * from admin_audit`;
  }), Error, "permission denied");
  const [{ u }] = await sql`select user_id as u from admin_identity`;
  assertEquals(u, me.id);
  await sql.end();
});

t("admin : recuperation reservee au proprietaire (pas service_role), avec confirmation et compte securise", async () => {
  const sql = db();
  await reset(sql);
  const me = await account(sql, "proprio@exemple.ca");
  await sql`select admin_initialize(${me.id}, ${me.email}, ${me.session}, 'ip')`;
  const fresh = await account(sql, "proprio@exemple.ca");
  const phrase = "JE REMPLACE L ADMINISTRATEUR CANALIX";
  await assertRejects(() => sql.begin(async (tx) => {
    await tx.unsafe(`set local role service_role`);
    await tx`select admin_recover(${fresh.id}, ${fresh.email}, ${phrase})`;
  }), Error, "permission denied");
  await assertRejects(() => sql`select admin_recover(${fresh.id}, ${fresh.email}, 'oui')`, Error, "confirmation_required");
  const noTotp = await account(sql, "proprio@exemple.ca", { totp: false });
  await assertRejects(() => sql`select admin_recover(${noTotp.id}, ${noTotp.email}, ${phrase})`, Error, "mfa_required");
  await sql`select admin_recover(${fresh.id}, ${fresh.email}, ${phrase})`;
  const [{ old }] = await sql`select admin_authorize(${me.id}, ${me.session}, ${iat()}) as old`;
  assertEquals(old, "not_admin");
  // Jetons du nouveau compte emis avant la recuperation : revoques aussi.
  const [{ early }] = await sql`select admin_authorize(${fresh.id}, ${fresh.session}, ${iat() - 30}) as early`;
  assertEquals(early, "session_revoked");
  const [{ now }] = await sql`select admin_authorize(${fresh.id}, ${fresh.session}, ${iat() + 5}) as now`;
  assertEquals(now, "ok");
  const [{ c }] = await sql`select count(*)::int as c from admin_audit where action in ('admin_initialized','admin_recovered')`;
  assertEquals(c >= 2, true);
  await sql.end();
});
