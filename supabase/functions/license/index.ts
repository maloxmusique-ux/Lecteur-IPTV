// Licence d'un appareil : statut, paiement, annulation, codes, achats des
// boutiques, suppression. Appelee par l'app avec { action, device, secret, ... }.
//
// Securite (V2) :
//  - chaque reponse de statut contient une licence signee (Ed25519) que l'app
//    verifie : modifier le cache local ne debloque rien ;
//  - un meme identifiant ne recommence jamais son essai (empreinte gardee) et
//    une adresse IP ne cree qu'un nombre limite d'essais par jour ;
//  - les codes cadeaux sont consommes en une seule operation SQL ;
//  - les achats Apple / Google sont verifies par le serveur.
import {
  cors, db, json, must, PLAN_CENTS, PLANS, priceFor, sha256, stripe,
} from "../_shared/common.ts";
import { ipHash, LicenseKeyError, licenseKeyId, licensePublicKey, sha256hex, signLicense } from "../_shared/security.ts";
import { appleTransaction, googlePurchase, type StoreState } from "../_shared/stores.ts";
import { applyStore } from "../_shared/entitlements.ts";
import { checkLimits } from "../_shared/ratelimit.ts";

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const TRIAL_DAYS = Number(Deno.env.get("TRIAL_DAYS") ?? "7");
const APP_NAME = Deno.env.get("APP_NAME") ?? "Canalix";
/** Nouveaux essais gratuits par adresse IP et par 24 h. */
const TRIALS_PER_IP = Number(Deno.env.get("TRIALS_PER_IP") ?? "3");

function page(title: string, text: string): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F8FA;color:#14171C;
font-family:system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:28px}p{color:#555;font-size:18px}</style>
</head><body><div><h1>${title}</h1><p>${text}</p></div></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

const checkedPrices = new Map<string, string | null>();

/** Verifie une fois par instance que le prix Stripe correspond au forfait. */
async function checkStripePrice(plan: string, priceId: string): Promise<string | null> {
  const key = `${plan}:${priceId}`;
  if (checkedPrices.has(key)) return checkedPrices.get(key)!;
  const pr = await stripe.prices.retrieve(priceId);
  const recurring = PLANS[plan].months > 0;
  let err: string | null = null;
  if (pr.currency !== "cad") err = `${plan}: devise ${pr.currency} au lieu de cad`;
  else if (pr.unit_amount !== PLAN_CENTS[plan]) err = `${plan}: ${pr.unit_amount} au lieu de ${PLAN_CENTS[plan]}`;
  else if (recurring !== !!pr.recurring) err = `${plan}: type de prix incorrect`;
  else if (recurring) {
    const r = pr.recurring!;
    const months = r.interval === "year" ? r.interval_count * 12 : r.interval === "month" ? r.interval_count : -1;
    if (months !== PLANS[plan].months) err = `${plan}: periode ${r.interval_count} ${r.interval} au lieu de ${PLANS[plan].months} mois`;
  }
  checkedPrices.set(key, err);
  return err;
}

/** Reseaux differents permis par 24 h pour une tele (Samsung, LG). */
const TV_NETWORKS_PER_DAY = Number(Deno.env.get("TV_NETWORKS_PER_DAY") ?? "4");

/** Comparaison a duree constante de deux empreintes hexadecimales. */
function sameHex(a: string, b: string): boolean {
  if (typeof a !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function status(mac: string, suspended = false) {
  const { data: d } = must(await db.from("devices").select("*").eq("mac", mac).single());
  const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
  const { data: pays } = must(await db.from("payments").select("*").eq("mac", mac)
    .order("created_at", { ascending: false }).limit(24));
  const now = Date.now();
  const paidActive = l && l.status !== "expired" &&
    (l.expires_at === null || new Date(l.expires_at).getTime() > now);
  const inTrial = new Date(d.trial_ends_at).getTime() > now;
  // Appareil suspendu (secret copie) : aucun acces tant que le support n'a
  // pas leve la suspension ; la licence signee le dit aussi hors ligne.
  const st = suspended ? "expired" : paidActive ? "active" : (!l && inTrial ? "trial" : "expired");
  const body = {
    status: st,
    trialEndsAt: d.trial_ends_at,
    // Pourquoi l'essai a ete refuse (deja utilise, limite du reseau).
    trialNote: d.trial_note ?? null,
    suspended,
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
    serverTime: new Date(now).toISOString(),
  };
  // Licence signee : ce que l'app a le droit de croire hors ligne.
  const token = await signLicense({
    d: mac,
    s: st,
    p: body.plan,
    e: body.expiresAt,
    t: body.trialEndsAt,
    // Renouvellement Stripe en cours : 3 jours de grace hors ligne apres la fin.
    r: !!paidActive && l?.source === "stripe" && !!l?.auto_renew,
    iat: now,
  });
  return { ...body, token };
}


/** Essais par adresse IP : 3 par 24 h, 6 par 30 jours. Au dela, l'appareil
 *  est cree sans essai (raison inscrite) ; il peut acheter ou demander un
 *  acces au support. */
const TRIALS_PER_MONTH = Number(Deno.env.get("TRIALS_PER_IP_MONTH") ?? "6");

/** Identifiant inconnu : creation, sans redonner un essai deja utilise.
 *  Un essai est deja utilise si l'identifiant OU l'indice d'installation
 *  (empreinte calculee par l'app, ex. ANDROID_ID) a deja eu un essai. */
async function register(ip: string, mac: string, hash: string, platform: string, rawHint: unknown) {
  const idHash = await sha256hex(`canalix-device:${mac}`);
  const hint = typeof rawHint === "string" && /^[0-9a-f]{64}$/.test(rawHint)
    ? await sha256hex(`canalix-hint-srv:${rawHint}`)
    : null;
  const hashes = hint ? [idHash, hint] : [idHash];
  const { data: seen } = must(await db.from("trial_history").select("trial_ends_at").in("id_hash", hashes)
    .order("trial_ends_at", { ascending: true }).limit(1));
  let trialEnds: string;
  let note: string | null = null;
  if (seen && seen.length) {
    trialEnds = seen[0].trial_ends_at; // essai deja utilise sur cet appareil
    if (new Date(trialEnds).getTime() <= Date.now()) note = "already_used";
  } else {
    const day = new Date(Date.now() - 86400000).toISOString();
    const month = new Date(Date.now() - 30 * 86400000).toISOString();
    const { count: perDay } = must(await db.from("device_creations").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).gte("created_at", day));
    const { count: perMonth } = must(await db.from("device_creations").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).gte("created_at", month));
    const limited = (perDay ?? 0) >= TRIALS_PER_IP || (perMonth ?? 0) >= TRIALS_PER_MONTH;
    trialEnds = limited ? new Date().toISOString() : new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString();
    if (limited) note = "network_limit";
    must(await db.from("device_creations").insert({ ip_hash: ip }));
    // Les traces d'adresse IP (empreintes) ne sont gardees que 30 jours.
    await db.from("device_creations").delete().lt("created_at", month);
    must(await db.from("trial_history").upsert(hashes.map((h) => ({ id_hash: h, trial_ends_at: trialEnds })), {
      onConflict: "id_hash", ignoreDuplicates: true,
    }));
  }
  const { error } = await db.from("devices").insert({
    mac, secret_hash: hash, platform, trial_ends_at: trialEnds, trial_note: note,
  });
  if (error) {
    // Creation simultanee : on relit et on verifie le secret.
    const { data: again } = must(await db.from("devices").select("secret_hash").eq("mac", mac).maybeSingle());
    if (!again || again.secret_hash !== hash) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  if (req.method === "GET") {
    const u = new URL(req.url);
    // Cle publique de verification des licences (a inscrire dans l'app).
    if (u.searchParams.has("pubkey")) {
      try {
        return json({ ed25519: await licensePublicKey(), kid: await licenseKeyId() });
      } catch (e) {
        if (e instanceof LicenseKeyError) return json({ error: e.message }, 503);
        throw e;
      }
    }
    // Pages affichees apres le paiement Stripe.
    if (u.searchParams.has("done")) {
      return page("Paiement reçu", `Merci ! Retourne dans ${APP_NAME} : ton appareil se débloque dès que le paiement est confirmé.`);
    }
    return page("Paiement annulé", `Aucun montant n'a été prélevé. Tu peux retourner dans ${APP_NAME}.`);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { action, device, secret, platform, plan, code: rawCode } = body;
    const mac = String(device ?? "").toUpperCase();
    if (!MAC.test(mac) || typeof secret !== "string" || secret.length < 16 || secret.length > 200) {
      return json({ error: "invalid device" }, 400);
    }
    // Limites de requetes (cote base, atomiques) : par adresse, par appareil
    // et au total. L'appareil et le total ne dependent d'aucun en-tete HTTP.
    const ip = await ipHash(req);
    // Base indisponible : refus explicite (503), jamais d'acces par defaut.
    const lim = await checkLimits((f, a) => db.rpc(f, a), [
      { key: `lic:ip:${ip}`, limit: 120, windowSeconds: 60 },
      { key: `lic:dev:${mac}`, limit: 30, windowSeconds: 60 },
      { key: "lic:all", limit: 6000, windowSeconds: 60 },
    ]);
    if (lim === "unavailable") return json({ error: "rate_limit_unavailable" }, 503);
    if (lim === "limited") return json({ error: "rate_limited" }, 429);

    // Appareil : creation au premier appel, puis verification du secret.
    const hash = await sha256(secret);
    const { data: existing } = must(await db.from("devices").select("secret_hash").eq("mac", mac).maybeSingle());
    if (!existing) {
      if (action === "delete") return json({ deleted: true });
      if (!(await register(ip, mac, hash, String(platform ?? "").slice(0, 40), body.hint))) {
        return json({ error: "forbidden" }, 403);
      }
    } else if (!sameHex(existing.secret_hash, hash)) {
      return json({ error: "forbidden" }, 403);
    } else {
      await db.from("devices").update({ last_seen_at: new Date().toISOString() }).eq("mac", mac);
    }

    // Reseaux vus par l'appareil : une tele dont le secret est copie sur
    // d'autres teles apparait sur plusieurs reseaux et est suspendue.
    if (action !== "delete") {
      const { data: suspended, error: netErr } = await db.rpc("note_device_network", {
        p_mac: mac, p_ip_hash: ip, p_max_tv: TV_NETWORKS_PER_DAY,
      });
      if (netErr) throw new Error(netErr.message);
      if (suspended === true) return json(await status(mac, true));
    }

    switch (action) {
      case "status":
        return json(await status(mac));

      case "checkout": {
        const p = String(plan ?? "");
        const price = priceFor(p);
        if (!PLANS[p] || !price) return json({ error: "unknown plan" }, 400);
        // Le prix configure dans Stripe doit etre exactement celui annonce.
        const priceErr = await checkStripePrice(p, price);
        if (priceErr) {
          console.error(priceErr);
          return json({ error: "price_misconfigured" }, 503);
        }
        const { data: l } = must(await db.from("licenses").select("plan, status, expires_at, source, auto_renew").eq("mac", mac).maybeSingle());
        if (l && l.plan === "lifetime" && l.status !== "expired" && l.expires_at === null) {
          return json({ error: "already_lifetime" }, 400);
        }
        // Abonnement App Store / Google Play en cours : pas de double paiement.
        if (l && l.status !== "expired" && l.expires_at && new Date(l.expires_at).getTime() > Date.now() &&
          (l.source === "apple" || l.source === "google") && l.auto_renew) {
          return json({ error: "already_subscribed" }, 400);
        }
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

      case "store": {
        // Achat App Store / Google Play a verifier.
        const store = String(body.store ?? "");
        let state: StoreState;
        try {
          if (store === "apple") {
            state = await appleTransaction(String(body.data ?? ""));
          } else if (store === "google") {
            state = await googlePurchase(String(body.product ?? ""), String(body.data ?? ""));
          } else {
            return json({ error: "unknown store" }, 400);
          }
        } catch (e) {
          const m = e instanceof Error ? e.message : "invalid";
          if (m === "store_not_configured") return json({ error: m }, 503);
          console.warn("store verify failed", m);
          return json({ error: "invalid_purchase" }, 400);
        }
        const err = await applyStore(mac, state);
        if (err) return json({ error: err }, 409);
        return json(await status(mac));
      }

      case "delete": {
        // « Supprimer mes donnees » : arret de tout paiement Stripe, montants
        // archives sans lien avec l'appareil (comptabilite), puis effacement
        // de l'appareil, de sa licence, de ses paiements et de ses codes.
        // Seule une empreinte de l'identifiant reste (trial_history), pour
        // qu'il ne recommence pas un essai gratuit.
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (l?.stripe_subscription_id) {
          try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja annule */ }
        }
        if (l?.stripe_customer_id) {
          try { await stripe.customers.del(l.stripe_customer_id); } catch (_) { /* deja supprime */ }
        }
        const { data: pays } = must(await db.from("payments")
          .select("id, plan, amount_cents, currency, created_at").eq("mac", mac));
        if (pays && pays.length) {
          must(await db.from("payments_archive").upsert(pays.map((p) => ({
            id: p.id, plan: p.plan, amount_cents: p.amount_cents, currency: p.currency, paid_at: p.created_at,
          }))));
        }
        must(await db.from("devices").delete().eq("mac", mac));
        return json({ deleted: true });
      }

      case "cancel":
      case "resume": {
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (!l?.stripe_subscription_id) return json({ error: "no subscription" }, 400);
        await stripe.subscriptions.update(l.stripe_subscription_id, {
          cancel_at_period_end: action === "cancel",
        });
        must(await db.from("licenses").update({
          auto_renew: action === "resume",
          status: action === "cancel" ? "canceled" : "active",
          updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        return json(await status(mac));
      }

      case "redeem": {
        // Code cadeau : "CANALIX-ABCD-EFGH" (tirets et espaces ignores).
        const code = String(rawCode ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40);
        // Code consomme ET licence activee dans la meme transaction SQL :
        // si l'activation echoue, le code reste disponible.
        const { error } = await db.rpc("redeem_and_grant", { p_code: code, p_mac: mac });
        if (error) {
          const m = String(error.message ?? "");
          for (const k of ["invalid_code", "already_redeemed", "used", "already_subscribed", "already_lifetime"]) {
            if (m.includes(k)) return json({ error: k }, 400);
          }
          throw error;
        }
        return json(await status(mac));
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    // Cle de signature absente ou invalide : erreur explicite, aucune licence.
    if (e instanceof LicenseKeyError) {
      console.error(`Licences impossibles a signer : ${e.message}`);
      return json({ error: e.message }, 503);
    }
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
