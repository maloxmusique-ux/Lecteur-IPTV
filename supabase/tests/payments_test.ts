// Abonnements Stripe : evenements dans le desordre, changements de forfait,
// retards de paiement, protections (a vie, boutiques). Fonction pure.
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key-0123456789");
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:1");
const { decideSubscription } = await import("../functions/_shared/common.ts");

const NOW = Date.parse("2026-12-03T12:00:00Z");
const DAY = 86400000;
const sec = (ms: number) => Math.floor(ms / 1000);
// deno-lint-ignore no-explicit-any
function sub(o: Record<string, any> = {}): any {
  return {
    id: "sub_new", status: "active", cancel_at_period_end: false, customer: "cus_1",
    metadata: { mac: "02:00:00:00:00:01", plan: "monthly" },
    current_period_start: sec(NOW - 10 * DAY), current_period_end: sec(NOW + 20 * DAY), ...o,
  };
}
const MAC = "02:00:00:00:00:01";

Deno.test("nouvel abonnement actif : licence active jusqu'a la fin de la periode", () => {
  const r = decideSubscription(sub(), MAC, null, NOW)!;
  assertEquals(r.status, "active");
  assertEquals(r.auto_renew, true);
  assertEquals(r.expires_at, new Date(NOW + 20 * DAY).toISOString());
});

Deno.test("desordre : « deleted » de l'ANCIEN abonnement apres un changement de forfait => ignore", () => {
  const cur = { status: "active", plan: "yearly", expires_at: new Date(NOW + 300 * DAY).toISOString(), source: "stripe", stripe_subscription_id: "sub_new" };
  assertEquals(decideSubscription(sub({ id: "sub_old", status: "canceled" }), MAC, cur, NOW), null);
});

Deno.test("desordre : « deleted » de l'ancien abonnement pendant le changement (licence sans abonnement) => ignore", () => {
  const cur = { status: "active", plan: "monthly", expires_at: new Date(NOW + 5 * DAY).toISOString(), source: "stripe", stripe_subscription_id: null };
  assertEquals(decideSubscription(sub({ id: "sub_old", status: "canceled" }), MAC, cur, NOW), null);
  // ... et le nouvel abonnement s'applique ensuite.
  const r = decideSubscription(sub({ id: "sub_new" }), MAC, cur, NOW)!;
  assertEquals(r.stripe_subscription_id, "sub_new");
});

Deno.test("meme etat recu deux fois ou dans le desordre : meme resultat (idempotent)", () => {
  const cur = { status: "active", plan: "monthly", expires_at: new Date(NOW + 20 * DAY).toISOString(), source: "stripe", stripe_subscription_id: "sub_new" };
  const a = decideSubscription(sub(), MAC, cur, NOW)!;
  const b = decideSubscription(sub(), MAC, { ...cur, ...a }, NOW)!;
  assertEquals({ ...a, updated_at: 0 }, { ...b, updated_at: 0 });
});

Deno.test("annulation : actif jusqu'a la fin, plus de renouvellement", () => {
  const r = decideSubscription(sub({ cancel_at_period_end: true }), MAC, null, NOW)!;
  assertEquals(r.status, "canceled");
  assertEquals(r.auto_renew, false);
});

Deno.test("fin d'abonnement : expire", () => {
  const cur = { status: "active", plan: "monthly", expires_at: new Date(NOW + DAY).toISOString(), source: "stripe", stripe_subscription_id: "sub_new" };
  const r = decideSubscription(sub({ status: "canceled" }), MAC, cur, NOW)!;
  assertEquals(r.status, "expired");
});

Deno.test("retard de paiement : 3 jours apres la periode payee, pas plus, meme relance tard", () => {
  const start = NOW - 2 * DAY;
  const s = sub({ status: "past_due", current_period_start: sec(start), current_period_end: sec(start + 30 * DAY) });
  const cur = { status: "active", plan: "monthly", expires_at: new Date(start).toISOString(), source: "stripe", stripe_subscription_id: "sub_new", paid_through: new Date(start).toISOString() };
  const r1 = decideSubscription(s, MAC, cur, NOW)!;
  const r2 = decideSubscription(s, MAC, { ...cur, ...r1 }, NOW + 10 * DAY)!;
  assertEquals(r1.expires_at, new Date(start + 3 * DAY).toISOString());
  assertEquals(r2.expires_at, r1.expires_at);
});

Deno.test("acces a vie actif : jamais remplace par un abonnement", () => {
  const cur = { status: "active", plan: "lifetime", expires_at: null, source: "stripe", stripe_subscription_id: null };
  assertEquals(decideSubscription(sub(), MAC, cur, NOW), null);
});

Deno.test("achat App Store / Google actif : jamais remplace", () => {
  for (const source of ["apple", "google"]) {
    const cur = { status: "active", plan: "yearly", expires_at: new Date(NOW + 100 * DAY).toISOString(), source, stripe_subscription_id: null };
    assertEquals(decideSubscription(sub(), MAC, cur, NOW), null);
  }
});

Deno.test("acces offert actif : remplace par l'abonnement paye", () => {
  const cur = { status: "active", plan: "monthly", expires_at: new Date(NOW + 5 * DAY).toISOString(), source: "gift", stripe_subscription_id: null };
  const r = decideSubscription(sub(), MAC, cur, NOW)!;
  assert(r);
  assertEquals(r.source, "stripe");
});

Deno.test("abonnement termine sans licence : rien a faire", () => {
  assertEquals(decideSubscription(sub({ status: "canceled" }), MAC, null, NOW), null);
  assertEquals(decideSubscription(sub({ status: "incomplete_expired" }), MAC, null, NOW), null);
});
