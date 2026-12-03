// Portail administrateur : tableau de bord, codes cadeaux, licences,
// historique et journal des actions.
//
// Securite (V2) :
//  - connexion par mot de passe (secret ADMIN_PASSWORD) et, si le secret
//    ADMIN_TOTP_SECRET existe, code a 6 chiffres d'une app d'authentification ;
//  - blocage apres 10 echecs en 15 min par adresse (50 au total) ;
//  - session signee de 12 h : le mot de passe n'est envoye qu'a la connexion ;
//  - chaque action qui modifie quelque chose est inscrite au journal ;
//  - aucune cle secrete dans le portail (il ne connait que la cle publique).
import { cors, db, json, must, sha256, stripe } from "../_shared/common.ts";
import { checkSession, ipHash, newSession, totpStep } from "../_shared/security.ts";
import { checkLimits } from "../_shared/ratelimit.ts";

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
// Sans 0/O, 1/I/L : faciles a dicter et a taper avec une telecommande.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const DURATIONS = [0, 1, 3, 6, 12];
const FAILS_PER_IP = 10;
const FAILS_GLOBAL = 50;
const WINDOW_MS = 15 * 60_000;

function newCode(): string {
  // Tirage sans biais (on rejette les octets >= 248 = 8 x 31).
  let out = "";
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return `CANALIX${out}`;
}

/** Affichage lisible : CANALIX-ABCD-EFGH. */
function pretty(code: string): string {
  return `${code.slice(0, 7)}-${code.slice(7, 11)}-${code.slice(11)}`;
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function passHash(): Promise<string | null> {
  const expected = Deno.env.get("ADMIN_PASSWORD") ?? "";
  return expected.length < 10 ? null : await sha256(expected);
}

/** Pagination : page (0...), taille 10 a 200 (50 par defaut). */
function paging(body: Record<string, unknown>) {
  const size = Math.min(200, Math.max(10, Math.floor(Number(body.size ?? 50)) || 50));
  const page = Math.max(0, Math.floor(Number(body.page ?? 0)) || 0);
  return { from: page * size, to: page * size + size - 1, page, size };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-session" },
    });
  }
  const ph = await passHash();
  if (!ph) return json({ error: "Le mot de passe ADMIN_PASSWORD n'est pas configuré (10 caractères minimum)." }, 503);

  const ip = await ipHash(req);
  // Limite generale (base, atomique) : par adresse et au total, en plus du
  // blocage des connexions ratees. Le total ne depend d'aucun en-tete.
  // Base indisponible : 503 explicite, jamais d'acces par defaut.
  const lim = await checkLimits((f, a) => db.rpc(f, a), [
    { key: `adm:ip:${ip}`, limit: 120, windowSeconds: 60 },
    { key: "adm:all", limit: 600, windowSeconds: 60 },
  ]);
  if (lim === "unavailable") {
    return json({ error: "Service momentanément indisponible (contrôle des requêtes). Réessaie plus tard." }, 503);
  }
  if (lim === "limited") return json({ error: "Trop de requêtes, réessaie dans une minute." }, 429);
  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");

  const audit = async (what: string, target: string | null, detail: Record<string, unknown> = {}) => {
    await db.from("admin_audit").insert({ action: what, target, detail, ip_hash: ip });
  };

  try {
    // ------------------------------------------------------------ Connexion
    if (action === "login") {
      const since = new Date(Date.now() - WINDOW_MS).toISOString();
      const { count: mine } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
        .eq("ip_hash", ip).eq("ok", false).gte("created_at", since));
      const { count: all } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
        .eq("ok", false).gte("created_at", since));
      if ((mine ?? 0) >= FAILS_PER_IP || (all ?? 0) >= FAILS_GLOBAL) {
        return json({ error: "Trop d'essais. Réessaie dans 15 minutes." }, 429);
      }
      const given = await sha256(String(body.password ?? ""));
      const totp = Deno.env.get("ADMIN_TOTP_SECRET");
      let ok = sameText(given, ph);
      if (ok && totp) {
        // Un code ne sert qu'une fois (pas de rejeu d'un code intercepte).
        const step = await totpStep(totp, String(body.otp ?? ""));
        ok = step !== null && !(await db.from("admin_totp_used").insert({ step })).error;
        await db.from("admin_totp_used").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString());
      }
      must(await db.from("admin_attempts").insert({ ip_hash: ip, ok }));
      // Menage : on ne garde que 30 jours de tentatives.
      await db.from("admin_attempts").delete().lt("created_at", new Date(Date.now() - 30 * 86400000).toISOString());
      // Journal des actions : 2 ans au plus (politique de confidentialite).
      await db.from("admin_audit").delete().lt("created_at", new Date(Date.now() - 730 * 86400000).toISOString());
      if (!ok) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: totp ? "Mot de passe ou code incorrect." : "Mot de passe incorrect.", otp: !!totp }, 401);
      }
      await audit("login", null);
      return json({ token: await newSession(ph), otp: !!totp });
    }

    // Lecture obligatoire : une erreur ici ne doit pas faire accepter une
    // session deconnectee par « Se deconnecter partout ».
    const { data: rev } = must(await db.from("admin_state").select("value").eq("key", "revoked_before").maybeSingle());
    const revokedBefore = Number(rev?.value ?? 0);
    if (!(await checkSession(req.headers.get("x-admin-session") ?? "", ph, revokedBefore))) {
      return json({ error: "session" }, 401);
    }

    switch (action) {
      case "logout": {
        // Deconnecte toutes les sessions ouvertes (tous les appareils).
        must(await db.from("admin_state").upsert({ key: "revoked_before", value: Date.now(), updated_at: new Date().toISOString() }));
        await audit("logout", null);
        return json({ ok: true });
      }

      case "stats": {
        // Calcule par la base (vues admin_*) : rien n'est charge en entier.
        const [st, rev, plat, revPlat, susp] = await Promise.all([
          db.from("admin_stats").select("*").single(),
          db.from("admin_revenue").select("*").single(),
          db.from("admin_platforms").select("*"),
          db.from("admin_revenue_platform").select("*"),
          db.from("devices").select("mac", { count: "exact", head: true }).not("suspended_at", "is", null),
        ]);
        for (const x of [st, rev, plat, revPlat, susp]) must(x);
        const n = (v: unknown) => Number(v ?? 0);
        const s0 = st.data!, r0 = rev.data!;
        return json({
          devices: n(s0.devices), devicesActive30d: n(s0.devices_active_30d), trials: n(s0.trials),
          active: n(s0.active), paying: n(s0.paying), gifted: n(s0.gifted), lifetime: n(s0.lifetime),
          renewing: n(s0.renewing), expired: n(s0.expired), codesUsed: n(s0.codes_used),
          disputes: n(s0.disputes), trialsRefused30d: n(s0.trials_refused_30d), suspended: n(susp.count),
          platforms: Object.fromEntries((plat.data ?? []).map((p) => [p.platform, n(p.devices)])),
          revenueByPlatform: Object.fromEntries((revPlat.data ?? []).map((p) => [p.platform, n(p.cents)])),
          revenueMonth: n(r0.month), revenueYear: n(r0.year), revenueTotal: n(r0.total),
          revenueLifetime: n(r0.lifetime), refunds: n(r0.refunds), disputed: n(r0.disputed),
        });
      }

      case "payments": {
        const { from, to, page, size } = paging(body);
        const { data, count } = must(await db.from("payments").select("id, mac, plan, amount_cents, currency, created_at", { count: "exact" })
          .order("created_at", { ascending: false }).range(from, to));
        return json({ payments: data ?? [], total: count ?? 0, page, size });
      }

      case "createCodes": {
        const months = Number(body.months);
        if (!DURATIONS.includes(months)) return json({ error: "Durée invalide" }, 400);
        const count = Math.min(50, Math.max(1, Math.floor(Number(body.count ?? 1))));
        const maxUses = Math.min(1000, Math.max(1, Math.floor(Number(body.maxUses ?? 1))));
        const note = String(body.note ?? "").slice(0, 200) || null;
        const rows = Array.from({ length: count }, () => ({ code: newCode(), months, max_uses: maxUses, note }));
        must(await db.from("promo_codes").insert(rows));
        await audit("createCodes", null, { count, months, maxUses, note });
        return json({ codes: rows.map((r) => pretty(r.code)) });
      }

      case "listCodes": {
        const { data } = must(await db.from("promo_codes").select("*").order("created_at", { ascending: false }).limit(300));
        return json({ codes: (data ?? []).map((c) => ({ ...c, pretty: pretty(c.code) })) });
      }

      case "codeUses": {
        const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const { data } = must(await db.from("redemptions").select("*").eq("code", code).order("created_at", { ascending: false }));
        return json({ uses: data ?? [] });
      }

      case "disableCode": {
        const code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        must(await db.from("promo_codes").update({ disabled: true }).eq("code", code));
        await audit("disableCode", code);
        return json({ ok: true });
      }

      case "grant": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const { data: d } = must(await db.from("devices").select("mac").eq("mac", mac).maybeSingle());
        if (!d) return json({ error: "Appareil inconnu : ouvre d'abord l'app sur l'appareil, connecté à Internet." }, 404);
        const months = Number(body.months);
        if (!DURATIONS.includes(months)) return json({ error: "Durée invalide" }, 400);
        const note = String(body.note ?? "").slice(0, 200) || "Activé par le portail";
        // Une transaction SQL : verrous, cumul des durees, refus d'un acces
        // payant ou a vie, journal ecrit seulement si l'activation l'est.
        const { error } = await db.rpc("admin_grant", { p_mac: mac, p_months: months, p_note: note, p_ip_hash: ip });
        if (error) {
          const m = error.message ?? "";
          if (m.includes("already_subscribed")) return json({ error: "Cet appareil a un accès payant actif (il n'est jamais remplacé)." }, 409);
          if (m.includes("already_lifetime")) return json({ error: "Cet appareil a déjà un accès à vie." }, 409);
          if (m.includes("unknown_device")) return json({ error: "Appareil inconnu." }, 404);
          if (m.includes("bad_duration")) return json({ error: "Durée invalide" }, 400);
          throw new Error(m);
        }
        return json({ ok: true });
      }

      case "setExpiry": {
        // Changer la date de fin d'un acces offert (prolonger ou raccourcir).
        const mac = String(body.mac ?? "").toUpperCase().trim();
        const date = new Date(String(body.date ?? ""));
        if (!MAC.test(mac) || isNaN(date.getTime())) return json({ error: "Données invalides" }, 400);
        const { data: l } = must(await db.from("licenses").select("source, plan").eq("mac", mac).maybeSingle());
        if (!l || l.source !== "gift") {
          return json({ error: "Seul un accès offert peut changer de date. Un abonnement payant suit son paiement." }, 400);
        }
        must(await db.from("licenses").update({
          expires_at: date.toISOString(), status: date.getTime() > Date.now() ? "active" : "expired",
          plan: l.plan === "lifetime" ? "monthly" : l.plan, updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        await audit("setExpiry", mac, { date: date.toISOString() });
        return json({ ok: true });
      }

      case "revoke": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        const { data: l } = must(await db.from("licenses").select("*").eq("mac", mac).maybeSingle());
        if (!l) return json({ error: "Aucune licence" }, 404);
        if (l.source === "apple" || l.source === "google") {
          return json({
            error: `Achat ${l.source === "apple" ? "App Store" : "Google Play"} : le remboursement et l'arrêt se font chez ${l.source === "apple" ? "Apple" : "Google"}. L'accès s'arrêtera tout seul.`,
          }, 400);
        }
        if (l.stripe_subscription_id) {
          // Arret immediat de l'abonnement Stripe : plus aucun prelevement.
          try { await stripe.subscriptions.cancel(l.stripe_subscription_id); } catch (_) { /* deja termine */ }
        }
        must(await db.from("licenses").update({
          status: "expired", auto_renew: false, expires_at: new Date().toISOString(),
          note: String(body.note ?? "").slice(0, 200) || "Retiré par le portail", updated_at: new Date().toISOString(),
        }).eq("mac", mac));
        await audit("revoke", mac, { source: l.source, plan: l.plan });
        return json({ ok: true });
      }

      case "devices": {
        const q = String(body.search ?? "").toUpperCase().replace(/[^0-9A-F:]/g, "").slice(0, 17);
        const filter = String(body.filter ?? "");
        const { from, to, page, size } = paging(body);
        let query = db.from("admin_devices").select("*", { count: "exact" }).order("installed_at", { ascending: false }).range(from, to);
        if (q) query = query.ilike("mac", `%${q}%`);
        if (filter === "gift") query = query.eq("source", "gift");
        if (filter === "paid") query = query.in("source", ["stripe", "apple", "google"]);
        if (filter === "expired") query = query.eq("status", "expired");
        if (filter === "suspended") query = query.not("suspended_at", "is", null);
        const { data, count } = must(await query);
        return json({ devices: data ?? [], total: count ?? 0, page, size });
      }

      case "history": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const [d, l, p, r, s, a] = await Promise.all([
          db.from("devices").select("mac, platform, created_at, last_seen_at, trial_ends_at, suspended_at, suspend_reason").eq("mac", mac).maybeSingle(),
          db.from("licenses").select("plan, status, expires_at, auto_renew, source, note, updated_at, paid_through").eq("mac", mac).maybeSingle(),
          db.from("payments").select("id, plan, amount_cents, currency, created_at").eq("mac", mac).order("created_at", { ascending: false }),
          db.from("redemptions").select("code, created_at").eq("mac", mac),
          db.from("store_purchases").select("store, product_id, plan, expires_at, revoked, auto_renew, environment, updated_at").eq("mac", mac),
          db.from("admin_audit").select("action, detail, created_at").eq("target", mac).order("created_at", { ascending: false }).limit(50),
        ]);
        for (const x of [d, l, p, r, s, a]) must(x);
        return json({
          device: d.data, license: l.data, payments: p.data ?? [], codes: r.data ?? [],
          store: s.data ?? [], actions: a.data ?? [],
        });
      }

      case "transfer": {
        // Client qui remplace son appareil : la licence (Stripe ou offerte)
        // passe de l'ancien identifiant au nouveau. L'ancien perd l'acces.
        const from = String(body.from ?? "").toUpperCase().trim();
        const to = String(body.to ?? "").toUpperCase().trim();
        if (!MAC.test(from) || !MAC.test(to) || from === to) return json({ error: "Identifiants invalides" }, 400);
        // Une transaction SQL (verrous dans un ordre fixe) : jamais de licence
        // perdue ni dupliquee, meme avec deux transferts simultanes.
        const { data: moved, error } = await db.rpc("admin_transfer", { p_from: from, p_to: to, p_ip_hash: ip });
        if (error) {
          const m = error.message ?? "";
          if (m.includes("unknown_device")) return json({ error: "Appareil inconnu : ouvre d'abord l'app sur le nouvel appareil, connecté à Internet." }, 404);
          if (m.includes("no_license")) return json({ error: "Aucune licence sur l'ancien appareil" }, 404);
          if (m.includes("store_purchase")) return json({ error: "Achat de boutique : il suffit de « Restaurer mes achats » sur le nouvel appareil." }, 400);
          if (m.includes("target_active")) return json({ error: "Le nouvel appareil a déjà un accès actif." }, 409);
          throw new Error(m);
        }
        // Renouvellements Stripe : le webhook retrouve la licence par
        // l'identifiant d'abonnement ; la mise a jour des metadonnees n'est
        // qu'un complement (son echec ne perd rien).
        let stripeNote: string | null = null;
        const subId = (moved as { stripe_subscription_id?: string | null })?.stripe_subscription_id;
        if (subId) {
          try {
            await stripe.subscriptions.update(subId, { metadata: { mac: to, plan: String((moved as { plan?: string }).plan ?? "") } });
          } catch (_) {
            stripeNote = "Licence transférée. Stripe n'a pas répondu pour noter le nouvel appareil : les renouvellements seront quand même rattachés à la bonne licence.";
            await audit("transfer_stripe_pending", to, { from });
          }
        }
        return json({ ok: true, warning: stripeNote });
      }

      case "unsuspend": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const { error } = await db.rpc("admin_unsuspend", { p_mac: mac, p_ip_hash: ip });
        if (error) {
          if ((error.message ?? "").includes("unknown_device")) return json({ error: "Appareil inconnu." }, 404);
          throw new Error(error.message);
        }
        return json({ ok: true });
      }

      case "audit": {
        const { from, to, page, size } = paging(body);
        const { data, count } = must(await db.from("admin_audit").select("action, target, detail, created_at", { count: "exact" })
          .order("created_at", { ascending: false }).range(from, to));
        return json({ entries: data ?? [], total: count ?? 0, page, size });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
