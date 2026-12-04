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
import { chargeRevokes, cryptoProvider, db, must, saveSubscription, stripe } from "../_shared/common.ts";
import type Stripe from "npm:stripe@17.7.0";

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
