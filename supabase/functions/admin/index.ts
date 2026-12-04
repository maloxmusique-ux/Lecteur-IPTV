// Administration de Canalix (tableau de bord integre a l'app) : statistiques,
// codes cadeaux, licences, historique et journal des actions.
//
// Securite (V3.2) : un seul administrateur, identifie par l'UUID de son compte
// Supabase Auth (table admin_identity), avec courriel verifie et TOTP (aal2).
// Chaque appel est verifie ici, cote serveur (voir _shared/admin_auth.ts) :
// masquer un bouton dans l'app n'est jamais une protection. Aucun mot de
// passe partage, aucune cle secrete dans l'app.
import { cors, db, json, must, stripe } from "../_shared/common.ts";
import { ipHash, licenseKeyId } from "../_shared/security.ts";
import { serverSecret } from "../_shared/secrets.ts";
import { checkLimits } from "../_shared/ratelimit.ts";
import { type AuthDeps, authorize, bearer, identify, refusal } from "../_shared/admin_auth.ts";

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
// Sans 0/O, 1/I/L : faciles a dicter et a taper avec une telecommande.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const DURATIONS = [0, 1, 3, 6, 12];
const REFUSED_PER_IP = 10;
const REFUSED_GLOBAL = 50;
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

/** Pagination : page (0...), taille 10 a 200 (50 par defaut). */
function paging(body: Record<string, unknown>) {
  const size = Math.min(200, Math.max(10, Math.floor(Number(body.size ?? 50)) || 50));
  const page = Math.max(0, Math.floor(Number(body.page ?? 0)) || 0);
  return { from: page * size, to: page * size + size - 1, page, size };
}

/** Supabase Auth valide le jeton (signature, expiration, compte). */
const deps: AuthDeps = {
  async getUser(jwt) {
    const { data, error } = await db.auth.getUser(jwt);
    if (error) {
      // Jeton refuse par Supabase Auth = pas d'utilisateur ; panne = exception.
      if ((error.status ?? 500) >= 500) throw new Error("auth indisponible");
      return null;
    }
    const u = data.user;
    return u ? { id: u.id, email: u.email ?? null, email_confirmed_at: u.email_confirmed_at ?? null } : null;
  },
  rpc: (f, a) => db.rpc(f, a),
};

/** Courriel prevu pour l'initialisation (secret ADMIN_EMAIL ou Vault, jamais dans l'app). */
async function setupEmail(): Promise<string> {
  try {
    return (await serverSecret("ADMIN_EMAIL")).toLowerCase();
  } catch {
    return "";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type" },
    });
  }
  const ip = await ipHash(req);
  // Limite generale (base, atomique) : par adresse et au total.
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
  const jwt = bearer(req);

  const audit = async (what: string, target: string | null, detail: Record<string, unknown> = {}) => {
    await db.from("admin_audit").insert({ action: what, target, detail, ip_hash: ip });
  };

  /** Trop de refus recents depuis cette adresse (ou au total) ? */
  const tooManyRefusals = async () => {
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const { count: mine } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ip_hash", ip).eq("ok", false).gte("created_at", since));
    const { count: all } = must(await db.from("admin_attempts").select("id", { count: "exact", head: true })
      .eq("ok", false).gte("created_at", since));
    return (mine ?? 0) >= REFUSED_PER_IP || (all ?? 0) >= REFUSED_GLOBAL;
  };
  const refuse = async (reason: string) => {
    const r = refusal(reason);
    if (reason !== "unavailable") {
      await db.from("admin_attempts").insert({ ip_hash: ip, ok: false });
      await audit("admin_refused", null, { reason, action });
      await new Promise((res) => setTimeout(res, 600));
    }
    return json({ error: r.error }, r.status);
  };

  try {
    if (await tooManyRefusals()) return json({ error: "Trop d'essais refusés. Réessaie dans 15 minutes." }, 429);

    // ------------------------------------------- Initialisation unique
    if (action === "initialize") {
      const who = await identify(deps, jwt);
      if (!who.ok) return await refuse(who.reason);
      const expected = await setupEmail();
      if (!expected) return json({ error: "Le secret ADMIN_EMAIL n'est pas configuré sur le serveur." }, 503);
      if ((who.user.email ?? "").toLowerCase() !== expected) return await refuse("not_admin");
      const { data, error } = await db.rpc("admin_initialize", {
        p_user_id: who.user.id, p_email: expected, p_session_id: who.claims.session_id, p_ip_hash: ip,
      });
      if (error) {
        const m = error.message ?? "";
        if (m.includes("already_initialized")) {
          await audit("admin_init_refused", null, { reason: "already_initialized" });
          return json({ error: "L'administrateur est déjà initialisé. Cette opération est verrouillée." }, 409);
        }
        if (m.includes("email_not_verified")) return json({ error: "Vérifie d'abord ton adresse courriel (lien reçu par courriel)." }, 403);
        if (m.includes("mfa")) return json({ error: "mfa_required" }, 403);
        if (m.includes("email_mismatch") || m.includes("unknown_user")) return await refuse("not_admin");
        throw new Error(m);
      }
      must(await db.from("admin_attempts").insert({ ip_hash: ip, ok: true }));
      return json({ ok: true, initialized: (data as { initialized?: boolean })?.initialized === true });
    }

    // ------------------------------- Tout le reste : administrateur seulement
    const auth = await authorize(deps, jwt);
    if (!auth.ok) {
      // Avant l'initialisation, seul le compte prevu (courriel verifie egal au
      // secret ADMIN_EMAIL) apprend qu'il peut initialiser.
      const setup = action === "session" && auth.reason === "not_initialized" && auth.user?.email_confirmed_at
        ? await setupEmail()
        : "";
      if (setup && (auth.user?.email ?? "").toLowerCase() === setup) {
        return json({ admin: false, setup: true, mfa: auth.claims?.aal === "aal2" });
      }
      if (action === "session" && auth.reason === "mfa_required") return json({ error: "mfa_required" }, 403);
      return await refuse(auth.reason);
    }

    switch (action) {
      case "session": {
        // Appele par l'app juste apres la connexion : connexion journalisee.
        must(await db.from("admin_attempts").insert({ ip_hash: ip, ok: true }));
        await audit("login", null, { session: auth.claims.session_id.slice(0, 8) });
        // Menage : 30 jours de tentatives, 2 ans de journal.
        await db.from("admin_attempts").delete().lt("created_at", new Date(Date.now() - 30 * 86400000).toISOString());
        await db.from("admin_audit").delete().lt("created_at", new Date(Date.now() - 730 * 86400000).toISOString());
        return json({ admin: true, email: auth.user.email });
      }

      case "logout": {
        // Deconnecte toutes les sessions administrateur (tous les appareils) :
        // date de revocation + fermeture des sessions chez Supabase Auth.
        must(await db.from("admin_state").upsert({ key: "revoked_before", value: Date.now(), updated_at: new Date().toISOString() }));
        try { await db.auth.admin.signOut(jwt, "global"); } catch (_) { /* la date de revocation suffit */ }
        await audit("logout", null);
        return json({ ok: true });
      }

      case "tech": {
        // Informations techniques : etat de la configuration, sans aucune valeur secrete.
        const has = (k: string) => (Deno.env.get(k) ?? "").length > 0;
        const inVault = async (k: string) => (await serverSecret(k).catch(() => "")).length > 0;
        const [privOk, pubOk, emailOk] = await Promise.all([
          inVault("LICENSE_ED25519_PRIVATE_KEY"), inVault("LICENSE_ED25519_PUBLIC_KEY"), inVault("ADMIN_EMAIL"),
        ]);
        let keyId: string | null = null;
        try { keyId = await licenseKeyId(); } catch (_) { keyId = null; }
        const [att, lastLogin, admin] = await Promise.all([
          db.from("admin_attempts").select("ok, created_at").order("created_at", { ascending: false }).limit(20),
          db.from("admin_audit").select("created_at").eq("action", "login").order("created_at", { ascending: false }).limit(1),
          db.from("admin_identity").select("initialized_at, recovered_at").single(),
        ]);
        for (const x of [att, lastLogin, admin]) must(x);
        return json({
          serverTime: new Date().toISOString(),
          licenseKeyId: keyId,
          secrets: {
            licensePrivateKey: privOk, licensePublicKey: pubOk,
            stripe: has("STRIPE_SECRET_KEY"), stripeWebhook: has("STRIPE_WEBHOOK_SECRET"),
            stripeLifetimePrice: has("STRIPE_PRICE_LIFETIME"), google: has("GOOGLE_SERVICE_ACCOUNT"),
            googleRtdn: has("GOOGLE_RTDN_TOKEN"), adminEmail: emailOk,
          },
          adminInitializedAt: admin.data?.initialized_at ?? null,
          adminRecoveredAt: admin.data?.recovered_at ?? null,
          lastLogin: lastLogin.data?.[0]?.created_at ?? null,
          attempts: att.data ?? [],
        });
      }

      case "store": {
        // Achats App Store et Google Play verifies par le serveur.
        const { from, to, page, size } = paging(body);
        let q = db.from("store_purchases").select("store, product_id, plan, mac, expires_at, revoked, auto_renew, environment, updated_at", { count: "exact" })
          .order("updated_at", { ascending: false }).range(from, to);
        if (body.store === "apple" || body.store === "google") q = q.eq("store", body.store);
        const { data, count } = must(await q);
        return json({ purchases: data ?? [], total: count ?? 0, page, size });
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
        const nowIso = new Date().toISOString();
        const storeCount = async (store: string, revoked: boolean) => {
          let q = db.from("store_purchases").select("id", { count: "exact", head: true }).eq("store", store).eq("revoked", revoked);
          if (!revoked) q = q.or(`expires_at.is.null,expires_at.gt.${nowIso}`);
          return must(await q).count ?? 0;
        };
        const [appleActive, googleActive, appleRefunded, googleRefunded] = await Promise.all([
          storeCount("apple", false), storeCount("google", false), storeCount("apple", true), storeCount("google", true),
        ]);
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
          store: { appleActive, googleActive, appleRefunded, googleRefunded },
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
