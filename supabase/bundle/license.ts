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
// Licence d'un appareil : statut, paiement, annulation, reactivation.
// Appelee par l'app avec { action, device, secret, platform, plan }.

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const TRIAL_DAYS = Number(Deno.env.get("TRIAL_DAYS") ?? "7");
const APP_NAME = Deno.env.get("APP_NAME") ?? "Canalix";

function page(title: string, text: string): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0E1116;color:#fff;
font-family:system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:28px}p{color:#bbb;font-size:18px}</style>
</head><body><div><h1>${title}</h1><p>${text}</p></div></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function status(mac: string) {
  const { data: d } = await db.from("devices").select("*").eq("mac", mac).single();
  const { data: l } = await db.from("licenses").select("*").eq("mac", mac).maybeSingle();
  const { data: pays } = await db.from("payments").select("*").eq("mac", mac)
    .order("created_at", { ascending: false }).limit(24);
  const now = Date.now();
  const paidActive = l && l.status !== "expired" &&
    (l.expires_at === null || new Date(l.expires_at).getTime() > now);
  const inTrial = new Date(d.trial_ends_at).getTime() > now;
  return {
    status: paidActive ? "active" : (!l && inTrial ? "trial" : "expired"),
    trialEndsAt: d.trial_ends_at,
    plan: l?.plan ?? null,
    expiresAt: l?.expires_at ?? null,
    autoRenew: paidActive ? (l?.auto_renew ?? false) : false,
    source: l?.source ?? "",
    payments: (pays ?? []).map((p) => ({
      date: p.created_at,
      amount: p.amount_cents,
      currency: p.currency,
      plan: p.plan,
      receiptUrl: p.receipt_url ?? "",
    })),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Pages affichees apres le paiement Stripe.
  if (req.method === "GET") {
    const u = new URL(req.url);
    if (u.searchParams.has("done")) {
      return page("Paiement réussi ✓", `Merci ! Retourne dans ${APP_NAME} : ton appareil se débloque tout seul.`);
    }
    return page("Paiement annulé", `Aucun montant n'a été prélevé. Tu peux retourner dans ${APP_NAME}.`);
  }

  try {
    const { action, device, secret, platform, plan, code: rawCode } = await req.json();
    const mac = String(device ?? "").toUpperCase();
    if (!MAC.test(mac) || typeof secret !== "string" || secret.length < 16) {
      return json({ error: "invalid device" }, 400);
    }

    // Appareil : creation au premier appel, puis verification du secret.
    const hash = await sha256(secret);
    const { data: existing } = await db.from("devices").select("secret_hash").eq("mac", mac).maybeSingle();
    if (!existing) {
      await db.from("devices").insert({
        mac,
        secret_hash: hash,
        platform: String(platform ?? ""),
        trial_ends_at: new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString(),
      });
    } else if (existing.secret_hash !== hash) {
      return json({ error: "forbidden" }, 403);
    } else {
      await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("mac", mac);
    }

    switch (action) {
      case "status":
        return json(await status(mac));

      case "checkout": {
        const p = String(plan ?? "");
        const price = priceFor(p);
        if (!PLANS[p] || !price) return json({ error: "unknown plan" }, 400);
        const recurring = PLANS[p].months > 0;
        const base = new URL(req.url);
        base.search = "";
        const session = await stripe.checkout.sessions.create({
          mode: recurring ? "subscription" : "payment",
          line_items: [{ price, quantity: 1 }],
          client_reference_id: mac,
          metadata: { mac, plan: p },
          ...(recurring
            ? { subscription_data: { metadata: { mac, plan: p } } }
            : { payment_intent_data: { metadata: { mac, plan: p } }, customer_creation: "always" }),
          automatic_tax: { enabled: Deno.env.get("STRIPE_TAX") === "1" },
          allow_promotion_codes: true,
          locale: "auto",
          success_url: `${base.toString()}?done=1`,
          cancel_url: `${base.toString()}?cancel=1`,
        });
        return json({ url: session.url });
      }

      case "delete": {
        // Bouton « Supprimer mes donnees » : on arrete tout paiement Stripe
        // en cours, on archive les montants payes sans lien avec l'appareil
        // (comptabilite), puis on efface l'appareil, sa licence, ses
        // paiements et ses codes utilises (suppression en cascade).
        const { data: l } = await db.from("licenses").select("*").eq("mac", mac).maybeSingle();
        if (l?.stripe_subscription_id) {
          try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja annule */ }
        }
        if (l?.stripe_customer_id) {
          try { await stripe.customers.del(l.stripe_customer_id); } catch (_) { /* deja supprime */ }
        }
        const { data: pays } = await db.from("payments")
          .select("id, plan, amount_cents, currency, created_at").eq("mac", mac);
        if (pays && pays.length) {
          const { error } = await db.from("payments_archive").upsert(pays.map((p) => ({
            id: p.id, plan: p.plan, amount_cents: p.amount_cents, currency: p.currency, paid_at: p.created_at,
          })));
          if (error) throw error;
        }
        const { error: delErr } = await db.from("devices").delete().eq("mac", mac);
        if (delErr) throw delErr;
        return json({ deleted: true });
      }

      case "cancel":
      case "resume": {
        const { data: l } = await db.from("licenses").select("*").eq("mac", mac).maybeSingle();
        if (!l?.stripe_subscription_id) return json({ error: "no subscription" }, 400);
        const sub = await stripe.subscriptions.update(l.stripe_subscription_id, {
          cancel_at_period_end: action === "cancel",
        });
        await db.from("licenses").update({
          auto_renew: action === "resume",
          status: action === "cancel" ? "canceled" : "active",
          updated_at: new Date().toISOString(),
        }).eq("mac", mac);
        void sub;
        return json(await status(mac));
      }

      case "redeem": {
        // Code cadeau : "CANALIX-ABCD-EFGH" (tirets et espaces ignores).
        const code = String(rawCode ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const { data: c } = await db.from("promo_codes").select("*").eq("code", code).maybeSingle();
        if (!c || c.disabled) return json({ error: "invalid_code" }, 400);
        const { data: used } = await db.from("redemptions").select("id").eq("code", code).eq("mac", mac).maybeSingle();
        if (used) return json({ error: "already_redeemed" }, 400);
        if (c.uses >= c.max_uses) return json({ error: "used" }, 400);
        const err = await grantAccess(mac, c.months, c.note ? `Code ${code} (${c.note})` : `Code ${code}`);
        if (err) return json({ error: err }, 400);
        await db.from("redemptions").insert({ code, mac });
        await db.from("promo_codes").update({ uses: c.uses + 1 }).eq("code", code);
        return json(await status(mac));
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
