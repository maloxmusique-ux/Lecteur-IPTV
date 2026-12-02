// Achats App Store / Google Play verifies : un achat debloque un seul
// appareil a la fois. Utilise par license (achat, restauration) et par
// store-notifications (renouvellement, remboursement, fin).
import { db, must } from "./common.ts";
import type { StoreState } from "./stores.ts";

/** Nombre de fois qu'un achat boutique peut changer d'appareil par 30 jours. */
const STORE_TRANSFERS_PER_MONTH = 3;

/** Enregistre l'etat d'un achat boutique et l'applique a l'appareil. */
export async function applyStore(mac: string, s: StoreState) {
  const { data: prev } = must(await db.from("store_purchases").select("*").eq("id", s.id).maybeSingle());
  let transfers = prev?.transfers ?? 0;
  let transferredAt: string | null = prev?.transferred_at ?? null;
  if (prev?.mac && prev.mac !== mac) {
    // Restauration sur un autre appareil : l'achat change d'appareil
    // (3 fois par periode de 30 jours au plus, contre le partage).
    const windowOpen = transferredAt && Date.now() - new Date(transferredAt).getTime() < 30 * 86400000;
    if (windowOpen && transfers >= STORE_TRANSFERS_PER_MONTH) return "too_many_transfers";
    if (!windowOpen) {
      transfers = 0;
      transferredAt = new Date().toISOString();
    }
    transfers += 1;
  }
  must(await db.from("store_purchases").upsert({
    id: s.id, store: s.store, product_id: s.productId, plan: s.plan, mac,
    expires_at: s.expiresAt, revoked: s.revoked, auto_renew: s.autoRenew,
    environment: s.environment, token: s.token ?? prev?.token ?? null,
    transfers, transferred_at: transferredAt, updated_at: new Date().toISOString(),
  }));
  await syncStoreLicense(mac);
  // L'ancien appareil perd l'acces qui venait de cet achat.
  if (prev?.mac && prev.mac !== mac) await syncStoreLicense(prev.mac);
  return null;
}

/** Licence d'un appareil a partir de ses achats boutiques verifies. */
export async function syncStoreLicense(mac: string) {
  const { data: purchases } = must(await db.from("store_purchases").select("*").eq("mac", mac));
  const now = Date.now();
  const valid = (purchases ?? []).filter((p) =>
    !p.revoked && (p.expires_at === null || new Date(p.expires_at).getTime() > now)
  );
  const { data: cur } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const curActive = cur && cur.status !== "expired" &&
    (cur.expires_at === null || new Date(cur.expires_at).getTime() > now);
  if (!valid.length) {
    // Plus d'achat valide : on ne retire que l'acces qui venait de la boutique.
    if (cur && (cur.source === "apple" || cur.source === "google") && curActive) {
      must(await db.from("licenses").update({
        status: "expired", auto_renew: false,
        expires_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("mac", mac));
    }
    return;
  }
  const best = valid.find((p) => p.expires_at === null) ??
    valid.reduce((a, b) => (new Date(a.expires_at).getTime() >= new Date(b.expires_at).getTime() ? a : b));
  // Abonnement Stripe en cours : il reste la source (pas de melange).
  if (curActive && cur.source === "stripe" && cur.auto_renew) return;
  // Un acces a vie deja acquis ailleurs (Stripe, cadeau) n'est pas remplace.
  if (curActive && cur.plan === "lifetime" && cur.source !== best.store) return;
  must(await db.from("licenses").upsert({
    mac,
    plan: best.plan,
    status: best.auto_renew === false && best.expires_at ? "canceled" : "active",
    expires_at: best.expires_at,
    auto_renew: best.expires_at === null ? false : best.auto_renew !== false,
    source: best.store,
    stripe_subscription_id: null,
    note: best.environment === "Sandbox" ? "Achat de test (bac a sable)" : null,
    updated_at: new Date().toISOString(),
  }));
}


/** Notification d'une boutique : met a jour un achat deja connu, sans
 *  changer d'appareil. Un achat inconnu est ignore (l'app l'enverra). */
export async function updateStoreState(s: StoreState): Promise<boolean> {
  const { data: prev } = must(await db.from("store_purchases").select("mac, token").eq("id", s.id).maybeSingle());
  if (!prev) return false;
  must(await db.from("store_purchases").update({
    product_id: s.productId, plan: s.plan, expires_at: s.expiresAt, revoked: s.revoked,
    auto_renew: s.autoRenew, environment: s.environment, token: s.token ?? prev.token,
    updated_at: new Date().toISOString(),
  }).eq("id", s.id));
  if (prev.mac) await syncStoreLicense(prev.mac);
  return true;
}
