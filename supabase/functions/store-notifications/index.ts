// Notifications des boutiques : renouvellements, delais de grace, fins,
// remboursements et retraits.
//
//  - Apple : App Store Server Notifications V2. Adresse a mettre dans App
//    Store Connect : .../functions/v1/store-notifications?store=apple
//    Le contenu est un JWS signe par Apple, verifie jusqu'a la racine Apple.
//  - Google : Real-time developer notifications (Pub/Sub, abonnement « push »)
//    vers .../functions/v1/store-notifications?store=google&k=<GOOGLE_RTDN_TOKEN>
//    Le message ne sert que de signal : l'etat de l'achat est toujours relu
//    aupres de Google. Un faux message ne peut donc rien debloquer.
import { db, json, must } from "../_shared/common.ts";
import { updateStoreState } from "../_shared/entitlements.ts";
import { appleTransaction, googlePurchase, verifyAppleJws } from "../_shared/stores.ts";
import { sha256hex } from "../_shared/security.ts";

async function apple(body: { signedPayload?: string }) {
  if (!body.signedPayload) return json({ error: "missing payload" }, 400);
  let n;
  try {
    n = await verifyAppleJws(body.signedPayload);
  } catch (e) {
    console.warn("apple notification rejected", e instanceof Error ? e.message : e);
    return json({ error: "invalid signature" }, 400);
  }
  const type = String(n.notificationType ?? "");
  if (type === "TEST") return json({ ok: true, test: true });
  const tx = n.data?.signedTransactionInfo;
  if (!tx) return json({ ok: true, ignored: type });
  let renewal;
  if (n.data?.signedRenewalInfo) {
    try { renewal = await verifyAppleJws(n.data.signedRenewalInfo); } catch (_) { renewal = undefined; }
  }
  try {
    const state = await appleTransaction(tx, renewal);
    // REFUND, REVOKE : revocationDate est rempli. EXPIRED, GRACE_PERIOD_EXPIRED :
    // la date de fin est passee. DID_RENEW : nouvelle date de fin.
    // DID_CHANGE_RENEWAL_STATUS : renouvellement automatique coupe ou repris.
    const known = await updateStoreState(state);
    return json({ ok: true, type, known });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (m === "wrong_app" || m === "unknown_product") return json({ ok: true, ignored: m });
    throw e;
  }
}

async function google(req: Request, body: { message?: { data?: string } }) {
  const expected = Deno.env.get("GOOGLE_RTDN_TOKEN");
  if (expected && new URL(req.url).searchParams.get("k") !== expected) return json({ error: "forbidden" }, 403);
  const raw = body.message?.data;
  if (!raw) return json({ error: "missing message" }, 400);
  // deno-lint-ignore no-explicit-any
  let m: any;
  try { m = JSON.parse(atob(raw)); } catch (_) { return json({ error: "bad message" }, 400); }
  if (m.testNotification) return json({ ok: true, test: true });
  const token: string | undefined = m.subscriptionNotification?.purchaseToken ??
    m.oneTimeProductNotification?.purchaseToken ?? m.voidedPurchaseNotification?.purchaseToken;
  if (!token) return json({ ok: true, ignored: true });
  // Produit : dans la notification, sinon celui de l'achat deja connu.
  const id = `google:${(await sha256hex(token)).slice(0, 40)}`;
  const { data: row } = must(await db.from("store_purchases").select("product_id").eq("id", id).maybeSingle());
  const product = m.subscriptionNotification?.subscriptionId ?? m.oneTimeProductNotification?.sku ?? row?.product_id;
  if (!product) return json({ ok: true, ignored: "unknown purchase" });
  try {
    const state = await googlePurchase(String(product), token);
    if (m.voidedPurchaseNotification) state.revoked = true; // rembourse ou annule par Google
    return json({ ok: true, known: await updateStoreState(state) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "store_not_configured") return json({ error: msg }, 503); // Pub/Sub reessaiera
    if (msg === "purchase_not_found" || msg === "unknown_product") return json({ ok: true, ignored: msg });
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const store = new URL(req.url).searchParams.get("store") ?? (body.signedPayload ? "apple" : "google");
    if (store === "apple") return await apple(body);
    if (store === "google") return await google(req, body);
    return json({ error: "unknown store" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
