// Outils partages par les fonctions de licence.
import Stripe from "npm:stripe@17.7.0";
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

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
  return !/^(ios|web)\b/i.test(String(platform ?? "").trim());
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
