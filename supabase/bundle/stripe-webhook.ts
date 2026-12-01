import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

// ---- partage (_shared/common.ts) ----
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
export function periodEnd(sub: Stripe.Subscription): string | null {
  // deno-lint-ignore no-explicit-any
  const s = sub as any;
  const end = s.current_period_end ?? s.items?.data?.[0]?.current_period_end;
  return end ? new Date(end * 1000).toISOString() : null;
}

/** Enregistre l'etat d'un abonnement Stripe dans la table licenses. */
export async function saveSubscription(sub: Stripe.Subscription, mac?: string) {
  const device = mac ?? sub.metadata?.mac;
  if (!device) return;
  const plan = sub.metadata?.plan ?? "monthly";
  const alive = ["active", "trialing", "past_due"].includes(sub.status);
  await db.from("licenses").upsert({
    mac: device,
    plan,
    status: alive ? (sub.cancel_at_period_end ? "canceled" : "active") : "expired",
    expires_at: periodEnd(sub),
    auto_renew: alive && !sub.cancel_at_period_end,
    source: "stripe",
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    stripe_subscription_id: sub.id,
    updated_at: new Date().toISOString(),
  });
}

/** Forfait correspondant a une duree offerte. */
export function planForMonths(months: number): string {
  return months === 0 ? "lifetime" : months === 1 ? "monthly" : months === 3 ? "quarterly"
    : months === 6 ? "semiannual" : months === 12 ? "yearly" : "monthly";
}

/**
 * Donne un acces gratuit a un appareil (code cadeau ou activation par le portail).
 * Une duree s'ajoute a l'acces offert deja en cours. Renvoie une erreur si
 * l'appareil a un abonnement payant qui se renouvelle (a annuler d'abord).
 */
export async function grantAccess(mac: string, months: number, note: string | null): Promise<string | null> {
  const { data: l } = await db.from("licenses").select("*").eq("mac", mac).maybeSingle();
  const now = new Date();
  const active = l && l.status !== "expired" && (l.expires_at === null || new Date(l.expires_at) > now);
  if (active && l.source === "stripe" && l.auto_renew) return "already_subscribed";
  if (active && l.plan === "lifetime") return "already_lifetime";
  let expires: string | null = null;
  if (months > 0) {
    const base = active && l.expires_at ? new Date(l.expires_at) : now;
    base.setMonth(base.getMonth() + months);
    expires = base.toISOString();
  }
  await db.from("licenses").upsert({
    mac,
    plan: planForMonths(months),
    status: "active",
    expires_at: expires,
    auto_renew: false,
    source: "gift",
    stripe_subscription_id: null,
    note,
    updated_at: now.toISOString(),
  });
  return null;
}

// ---- fonction ----
// Evenements Stripe : paiements, renouvellements, annulations.

async function addPayment(p: {
  id: string; mac: string; plan?: string | null; amount: number; currency: string; receipt?: string | null;
}) {
  await db.from("payments").upsert({
    id: p.id,
    mac: p.mac,
    plan: p.plan ?? null,
    amount_cents: p.amount,
    currency: p.currency,
    receipt_url: p.receipt ?? null,
  });
}

Deno.serve(async (req) => {
  const sig = req.headers.get("Stripe-Signature");
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      body, sig ?? "", Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "", undefined, cryptoProvider,
    );
  } catch (_) {
    return new Response("bad signature", { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const s = event.data.object as Stripe.Checkout.Session;
        const mac = s.metadata?.mac ?? s.client_reference_id;
        const plan = s.metadata?.plan ?? null;
        if (!mac) break;
        if (s.mode === "payment") {
          // Achat a vie.
          await db.from("licenses").upsert({
            mac, plan: "lifetime", status: "active", expires_at: null, auto_renew: false,
            source: "stripe",
            stripe_customer_id: typeof s.customer === "string" ? s.customer : null,
            stripe_subscription_id: null,
            updated_at: new Date().toISOString(),
          });
          let receipt: string | null = null;
          if (typeof s.payment_intent === "string") {
            const pi = await stripe.paymentIntents.retrieve(s.payment_intent, { expand: ["latest_charge"] });
            // deno-lint-ignore no-explicit-any
            receipt = (pi.latest_charge as any)?.receipt_url ?? null;
          }
          await addPayment({
            id: String(s.payment_intent ?? s.id), mac, plan,
            amount: s.amount_total ?? 0, currency: s.currency ?? "cad", receipt,
          });
        } else if (typeof s.subscription === "string") {
          // Nouvel abonnement : on arrete l'ancien s'il existe (changement de forfait).
          const { data: old } = await db.from("licenses").select("stripe_subscription_id").eq("mac", mac).maybeSingle();
          if (old?.stripe_subscription_id && old.stripe_subscription_id !== s.subscription) {
            try { await stripe.subscriptions.cancel(old.stripe_subscription_id); } catch (_) { /* deja termine */ }
          }
          const sub = await stripe.subscriptions.retrieve(s.subscription);
          await saveSubscription(sub, mac);
        }
        break;
      }

      case "invoice.paid": {
        const inv = event.data.object as Stripe.Invoice;
        // deno-lint-ignore no-explicit-any
        const subId = (inv as any).subscription ?? (inv as any).parent?.subscription_details?.subscription;
        if (!subId) break;
        const sub = await stripe.subscriptions.retrieve(String(subId));
        await saveSubscription(sub);
        if (sub.metadata?.mac && inv.amount_paid > 0) {
          await addPayment({
            id: inv.id ?? String(Date.now()), mac: sub.metadata.mac, plan: sub.metadata.plan,
            amount: inv.amount_paid, currency: inv.currency, receipt: inv.hosted_invoice_url,
          });
        }
        break;
      }

      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        // On ne touche qu'a l'abonnement actuel de l'appareil.
        const { data: l } = await db.from("licenses").select("stripe_subscription_id")
          .eq("mac", sub.metadata?.mac ?? "").maybeSingle();
        if (l && l.stripe_subscription_id && l.stripe_subscription_id !== sub.id) break;
        await saveSubscription(sub);
        break;
      }
    }
  } catch (e) {
    console.error(e);
    return new Response("error", { status: 500 });
  }
  return new Response("ok");
});
