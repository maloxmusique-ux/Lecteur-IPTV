// Fichier genere par supabase/bundle/build.py a partir de supabase/functions/stripe-webhook.
// Ne pas modifier a la main : modifier les sources puis relancer le script.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

// ---- _shared/common.ts ----
// Outils partages par les fonctions de licence.


// Stripe refuse une cle vide au demarrage : valeur de remplacement tant
// que STRIPE_SECRET_KEY n'est pas configuree (les paiements echouent alors).
export const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "sk_test_not_configured", {
  httpClient: Stripe.createFetchHttpClient(),
});
export const cryptoProvider = Stripe.createSubtleCryptoProvider();

export const db = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

export const PLANS: Record<string, { months: number }> = {
  monthly: { months: 1 },
  quarterly: { months: 3 },
  semiannual: { months: 6 },
  yearly: { months: 12 },
  lifetime: { months: 0 },
};

/** Prix Stripe conforme au forfait ? Null si oui, sinon la raison.
 *  Le prix facture doit etre exactement celui affiche (devise CAD, montant,
 *  paiement unique pour l'acces a vie, periode pour les abonnements). */
export function priceProblem(
  plan: string,
  pr: { currency: string; unit_amount: number | null; active?: boolean; recurring?: { interval: string; interval_count: number } | null },
): string | null {
  const months = PLANS[plan]?.months;
  if (months === undefined) return `${plan}: forfait inconnu`;
  if (pr.active === false) return `${plan}: prix Stripe archive`;
  if (pr.currency !== "cad") return `${plan}: devise ${pr.currency} au lieu de cad`;
  if (pr.unit_amount !== PLAN_CENTS[plan]) return `${plan}: ${pr.unit_amount} au lieu de ${PLAN_CENTS[plan]}`;
  const recurring = months > 0;
  if (recurring !== !!pr.recurring) return `${plan}: type de prix incorrect`;
  if (recurring) {
    const r = pr.recurring!;
    const m = r.interval === "year" ? r.interval_count * 12 : r.interval === "month" ? r.interval_count : -1;
    if (m !== months) return `${plan}: periode ${r.interval_count} ${r.interval} au lieu de ${months} mois`;
  }
  return null;
}

/** iPhone et iPad : l'essai de 7 jours est l'offre de lancement de l'App
 *  Store (sur les abonnements), pas un essai du serveur (sinon 14 jours). */
export function serverTrial(platform: string): boolean {
  return !/^ios\b/i.test(String(platform ?? "").trim());
}

/** Un remboursement ou une contestation retire-t-il l'acces actuel ?
 *  Un acces a vie (199 $) n'est retire que si c'est le paiement a vie
 *  lui-meme qui est rembourse ou conteste, jamais pour un ancien paiement
 *  mensuel. Paiement introuvable sur un acces a vie : a examiner par
 *  l'administrateur (journal), pas de retrait automatique. */
export function chargeRevokes(licensePlan: string | null | undefined, paymentPlan: string | null | undefined): "revoke" | "keep" | "review" {
  if (licensePlan !== "lifetime") return "revoke";
  if (paymentPlan === "lifetime") return "revoke";
  return paymentPlan ? "keep" : "review";
}

/** Prix annonces dans l'app (cents, dollars canadiens). Ne pas modifier
 *  sans changer aussi lib/config/brand.dart (Plan) et les boutiques. */
export const PLAN_CENTS: Record<string, number> = {
  monthly: 299, quarterly: 799, semiannual: 1299, yearly: 1999, lifetime: 19900, // 199,00 $ CA (V3.2) ; les acces a vie deja vendus restent a vie
};

/** Identifiant Stripe du prix d'un forfait (variables STRIPE_PRICE_MONTHLY...). */
export function priceFor(plan: string): string | undefined {
  return Deno.env.get(`STRIPE_PRICE_${plan.toUpperCase()}`) ?? undefined;
}

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

/** Fin de periode d'un abonnement (compatible anciennes et nouvelles API). */
export function periodStart(sub: Stripe.Subscription): string | null {
  // deno-lint-ignore no-explicit-any
  const s = sub as any;
  const start = s.current_period_start ?? s.items?.data?.[0]?.current_period_start;
  return start ? new Date(start * 1000).toISOString() : null;
}

/** Fin d'acces d'un abonnement en retard de paiement : 3 jours apres la fin
 *  de la periode payee. Sans date payee connue, la periode impayee commence
 *  a current_period_start (= fin de la derniere periode payee) : la grace ne
 *  se recalcule donc pas a chaque relance de Stripe. */
export function graceEnd(paidThrough: string | null, unpaidStart: string | null, now = Date.now()): string {
  const base = paidThrough ? new Date(paidThrough).getTime()
    : unpaidStart ? new Date(unpaidStart).getTime()
    : now;
  return new Date(base + GRACE_DAYS * 86400000).toISOString();
}

export function periodEnd(sub: Stripe.Subscription): string | null {
  // deno-lint-ignore no-explicit-any
  const s = sub as any;
  const end = s.current_period_end ?? s.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000).toISOString() : null;
}

/** Erreur de base de donnees : on la remonte (Stripe reessaiera). */
// deno-lint-ignore no-explicit-any
export function must<T extends { error: any }>(r: T): T {
  if (r.error) throw r.error;
  return r;
}

/** Jours de grace quand un renouvellement par carte echoue. */
export const GRACE_DAYS = 3;

/** Enregistre l'etat d'un abonnement Stripe dans la table licenses.
 *  Un abonnement en retard de paiement (past_due) ne garde l'acces que
 *  jusqu'a la fin de la periode payee + 3 jours. Un acces a vie ou offert
 *  n'est jamais ecrase par un evenement d'abonnement. */
// deno-lint-ignore no-explicit-any
type LicenseRow = Record<string, any>;

/**
 * Nouvelle ligne de licence pour cet etat d'abonnement Stripe, ou null s'il
 * ne doit rien changer. Fonction pure (testee) ; le webhook relit toujours
 * l'abonnement chez Stripe, donc l'ordre d'arrivee des evenements ne compte pas.
 * Regles :
 *  * un acces a vie ou un achat App Store / Google Play actif n'est jamais remplace ;
 *  * un autre abonnement que celui de la licence ne la touche pas ;
 *  * un abonnement termine ne touche jamais une licence qui n'est pas la sienne
 *    (ex. ancien abonnement arrete apres un changement de forfait) ;
 *  * en retard de paiement : 3 jours apres la fin de la periode payee.
 */
export function decideSubscription(sub: Stripe.Subscription, device: string, cur: LicenseRow | null, now = Date.now()): LicenseRow | null {
  const alive = ["active", "trialing", "past_due"].includes(sub.status);
  if (cur) {
    const curActive = cur.status !== "expired" && (cur.expires_at === null || new Date(cur.expires_at).getTime() > now);
    if (curActive && cur.plan === "lifetime") return null;
    if (curActive && (cur.source === "apple" || cur.source === "google")) return null;
    if (cur.stripe_subscription_id && cur.stripe_subscription_id !== sub.id) return null;
    if (!alive && cur.stripe_subscription_id !== sub.id) return null;
  } else if (!alive) {
    return null; // rien a retirer
  }
  const plan = sub.metadata?.plan ?? "monthly";
  let expires = periodEnd(sub);
  if (sub.status === "past_due") {
    const limit = graceEnd(cur?.paid_through ?? null, periodStart(sub), now);
    if (!expires || limit < expires) expires = limit;
  }
  return {
    mac: device,
    plan,
    status: alive ? (sub.cancel_at_period_end ? "canceled" : "active") : "expired",
    expires_at: alive ? expires : (expires ?? new Date(now).toISOString()),
    paid_through: sub.status === "past_due" ? (cur?.paid_through ?? periodStart(sub)) : periodEnd(sub),
    auto_renew: alive && !sub.cancel_at_period_end,
    source: "stripe",
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    updated_at: new Date(now).toISOString(),
  };
}

export async function saveSubscription(sub: Stripe.Subscription, mac?: string) {
  // La licence qui porte deja cet abonnement fait foi (transfert par le
  // portail : les metadonnees Stripe peuvent encore viser l'ancien appareil).
  const { data: owner } = must(await db.from("licenses").select("mac").eq("stripe_subscription_id", sub.id).maybeSingle());
  const device = owner?.mac ?? mac ?? sub.metadata?.mac;
  if (!device) return;
  const { data: cur } = must(await db.from("licenses").select("*").eq("mac", device).maybeSingle());
  const row = decideSubscription(sub, device, cur);
  if (row) must(await db.from("licenses").upsert(row));
}

/** Forfait correspondant a une duree offerte. */
export function planForMonths(months: number): string {
  return months === 0 ? "lifetime" : months === 1 ? "monthly" : months === 3 ? "quarterly"
    : months === 6 ? "semiannual" : months === 12 ? "yearly" : "monthly";
}

// Les acces offerts (codes, portail) sont donnes par les fonctions SQL
// redeem_and_grant et admin_grant : une transaction avec verrous.

// ---- stripe-webhook/index.ts ----
// Evenements Stripe : paiements, renouvellements, annulations, echecs,
// remboursements et contestations.
//
// Securite (V2) :
//  - signature Stripe obligatoire (STRIPE_WEBHOOK_SECRET) ;
//  - chaque evenement n'agit qu'une fois (table stripe_events, reservee
//    avant le traitement, liberee en cas d'erreur) ;
//  - l'acces a vie n'est donne que si le paiement est reellement encaisse
//    (payment_status = paid, ou evenement async_payment_succeeded) ;
//  - un remboursement complet ou une contestation retire l'acces paye ;
//  - toute erreur de base de donnees renvoie 500 : Stripe reessaie.


async function addPayment(p: {
  id: string; mac: string; plan?: string | null; amount: number; currency: string; receipt?: string | null;
}) {
  // L'appareil a pu etre supprime entre-temps : on archive le montant seul.
  const { data: d } = must(await db.from("devices").select("mac").eq("mac", p.mac).maybeSingle());
  if (!d) {
    must(await db.from("payments_archive").upsert({
      id: p.id, plan: p.plan ?? null, amount_cents: p.amount, currency: p.currency, paid_at: new Date().toISOString(),
    }));
    return;
  }
  must(await db.from("payments").upsert({
    id: p.id,
    mac: p.mac,
    plan: p.plan ?? null,
    amount_cents: p.amount,
    currency: p.currency,
    receipt_url: p.receipt ?? null,
  }));
}

/** Achat a vie encaisse : licence a vie + arret de l'abonnement en cours. */
async function grantLifetime(s: Stripe.Checkout.Session) {
  const mac = s.metadata?.mac ?? s.client_reference_id;
  if (!mac) return;
  const { data: d } = must(await db.from("devices").select("mac").eq("mac", mac).maybeSingle());
  if (!d) return; // appareil supprime : rien a debloquer
  const { data: old } = must(await db.from("licenses").select("stripe_subscription_id").eq("mac", mac).maybeSingle());
  if (old?.stripe_subscription_id) {
    // Plus besoin de payer chaque mois : l'abonnement est arrete.
    try { await stripe.subscriptions.cancel(old.stripe_subscription_id); } catch (_) { /* deja termine */ }
  }
  must(await db.from("licenses").upsert({
    mac, plan: "lifetime", status: "active", expires_at: null, auto_renew: false,
    paid_through: null,
    source: "stripe",
    stripe_customer_id: typeof s.customer === "string" ? s.customer : null,
    stripe_subscription_id: null,
    note: null,
    updated_at: new Date().toISOString(),
  }));
  let receipt: string | null = null;
  if (typeof s.payment_intent === "string") {
    const pi = await stripe.paymentIntents.retrieve(s.payment_intent, { expand: ["latest_charge"] });
    // deno-lint-ignore no-explicit-any
    receipt = (pi.latest_charge as any)?.receipt_url ?? null;
  }
  await addPayment({
    id: String(s.payment_intent ?? s.id), mac, plan: "lifetime",
    amount: s.amount_total ?? 0, currency: s.currency ?? "cad", receipt,
  });
}

/** Appareil concerne par un paiement (metadonnees, sinon client Stripe). */
async function macForCharge(ch: Stripe.Charge): Promise<string | null> {
  if (ch.metadata?.mac) return ch.metadata.mac;
  if (typeof ch.payment_intent === "string") {
    const pi = await stripe.paymentIntents.retrieve(ch.payment_intent);
    if (pi.metadata?.mac) return pi.metadata.mac;
  }
  const customer = typeof ch.customer === "string" ? ch.customer : ch.customer?.id;
  if (customer) {
    const { data } = must(await db.from("licenses").select("mac").eq("stripe_customer_id", customer).maybeSingle());
    return data?.mac ?? null;
  }
  return null;
}

/** Remboursement complet ou contestation : l'acces paye par Stripe s'arrete. */
async function withdraw(mac: string, reason: string, ch?: Stripe.Charge) {
  const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  if (!l || l.source !== "stripe") return; // un acces offert ou boutique n'est pas touche
  if (ch) {
    // Quel paiement est rembourse ou conteste ? (un ancien mensuel ne retire
    // jamais un acces a vie achete ensuite)
    const ids = [ch.payment_intent, ch.id, (ch as unknown as { invoice?: unknown }).invoice]
      .map((x) => (typeof x === "string" ? x : (x as { id?: string } | null)?.id)).filter((x): x is string => !!x);
    const { data: pays } = must(await db.from("payments").select("plan").in("id", ids).limit(1));
    const verdict = chargeRevokes(l.plan, pays?.[0]?.plan ?? null);
    if (verdict !== "revoke") {
      must(await db.from("admin_audit").insert({
        action: verdict === "keep" ? "refund_kept_lifetime" : "refund_review", target: mac,
        detail: { reason, charge: ch.id },
      }));
      return;
    }
  }
  if (l.stripe_subscription_id) {
    try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja termine */ }
  }
  must(await db.from("licenses").update({
    status: "expired", auto_renew: false, expires_at: new Date().toISOString(),
    note: reason, updated_at: new Date().toISOString(),
  }).eq("mac", mac));
}

function subIdOf(inv: Stripe.Invoice): string | null {
  // deno-lint-ignore no-explicit-any
  const i = inv as any;
  const id = i.subscription ?? i.parent?.subscription_details?.subscription;
  return id ? String(typeof id === "string" ? id : id.id) : null;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "";
  if (!secret) {
    console.error("STRIPE_WEBHOOK_SECRET manquant");
    return new Response("not configured", { status: 500 });
  }
  const sig = req.headers.get("Stripe-Signature");
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, sig ?? "", secret, undefined, cryptoProvider);
  } catch (_) {
    return new Response("bad signature", { status: 400 });
  }

  // Reserve l'evenement AVANT de le traiter : deux livraisons simultanees du
  // meme evenement ne peuvent pas passer toutes les deux (cle primaire).
  const { error: dup } = await db.from("stripe_events").insert({ id: event.id, type: event.type });
  if (dup) {
    if (dup.code === "23505") return new Response("ok (duplicate)");
    console.error(dup);
    return new Response("error", { status: 500 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const s = event.data.object as Stripe.Checkout.Session;
        const mac = s.metadata?.mac ?? s.client_reference_id;
        if (!mac) break;
        if (s.mode === "payment") {
          // Paiement differe (ex. virement) : on attend async_payment_succeeded.
          if (s.payment_status !== "paid") break;
          await grantLifetime(s);
        } else if (typeof s.subscription === "string") {
          // Nouvel abonnement : on arrete l'ancien s'il existe (changement de forfait).
          const { data: old } = must(await db.from("licenses").select("stripe_subscription_id, plan, status, expires_at, source")
            .eq("mac", mac).maybeSingle());
          const oldActive = old && old.status !== "expired" && (old.expires_at === null || new Date(old.expires_at) > new Date());
          if (oldActive && old.plan === "lifetime") {
            // Deja a vie : ce nouvel abonnement est inutile, on l'arrete et on rembourse.
            try {
              await stripe.subscriptions.cancel(s.subscription);
              if (typeof s.invoice === "string") {
                const inv = await stripe.invoices.retrieve(s.invoice);
                // deno-lint-ignore no-explicit-any
                const pi = (inv as any).payment_intent;
                if (pi) await stripe.refunds.create({ payment_intent: String(typeof pi === "string" ? pi : pi.id) });
              }
            } catch (e) { console.error("doublon a vie", e); }
            break;
          }
          if (old?.stripe_subscription_id && old.stripe_subscription_id !== s.subscription) {
            try { await stripe.subscriptions.cancel(old.stripe_subscription_id); } catch (_) { /* deja termine */ }
            must(await db.from("licenses").update({ stripe_subscription_id: null }).eq("mac", mac));
          }
          const sub = await stripe.subscriptions.retrieve(s.subscription);
          await saveSubscription(sub, mac);
        }
        break;
      }

      case "checkout.session.async_payment_failed":
        // Rien n'a ete encaisse : aucun acces n'avait ete donne.
        break;

      case "invoice.paid": {
        const inv = event.data.object as Stripe.Invoice;
        const subId = subIdOf(inv);
        if (!subId) break;
        const sub = await stripe.subscriptions.retrieve(subId);
        await saveSubscription(sub);
        if (sub.metadata?.mac && inv.amount_paid > 0) {
          await addPayment({
            id: inv.id ?? `inv:${event.id}`, mac: sub.metadata.mac, plan: sub.metadata.plan,
            amount: inv.amount_paid, currency: inv.currency, receipt: inv.hosted_invoice_url,
          });
        }
        break;
      }

      case "invoice.payment_failed": {
        // Renouvellement refuse : l'abonnement passe en retard (past_due),
        // l'acces reste 3 jours apres la fin de la periode payee.
        const inv = event.data.object as Stripe.Invoice;
        const subId = subIdOf(inv);
        if (!subId) break;
        await saveSubscription(await stripe.subscriptions.retrieve(subId));
        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        // On relit l'abonnement : l'ordre d'arrivee des evenements n'importe pas.
        const evSub = event.data.object as Stripe.Subscription;
        let sub = evSub;
        try { sub = await stripe.subscriptions.retrieve(evSub.id); } catch (_) { /* on garde la copie recue */ }
        await saveSubscription(sub);
        break;
      }

      case "charge.refunded": {
        const ch = event.data.object as Stripe.Charge;
        const mac = await macForCharge(ch);
        if (!mac) break;
        must(await db.from("payments").upsert({
          id: `refund:${ch.id}`, mac, plan: "refund",
          amount_cents: -ch.amount_refunded, currency: ch.currency, receipt_url: null,
        }));
        // Remboursement partiel : geste commercial, l'acces reste.
        if (ch.refunded) await withdraw(mac, "Rembourse", ch);
        break;
      }

      case "charge.dispute.created": {
        const dp = event.data.object as Stripe.Dispute;
        const chId = typeof dp.charge === "string" ? dp.charge : dp.charge.id;
        const charge = await stripe.charges.retrieve(chId);
        const mac = await macForCharge(charge);
        must(await db.from("stripe_disputes").upsert({
          id: dp.id, mac, amount_cents: dp.amount, currency: dp.currency, status: dp.status,
        }));
        if (mac) await withdraw(mac, "Paiement conteste", charge);
        break;
      }
    }
  } catch (e) {
    console.error(e);
    // Echec : l'evenement est libere pour que Stripe le renvoie.
    await db.from("stripe_events").delete().eq("id", event.id);
    return new Response("error", { status: 500 });
  }
  return new Response("ok");
});
