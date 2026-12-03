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
import { cors, db, grantAccess, json, must, sha256, stripe } from "../_shared/common.ts";
import { checkSession, ipHash, newSession, totpStep } from "../_shared/security.ts";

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

const isActive = (l: { status: string | null; expires_at: string | null } | null, now = Date.now()) =>
  !!l && !!l.status && l.status !== "expired" && (l.expires_at === null || new Date(l.expires_at).getTime() > now);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...cors, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-admin-session" },
    });
  }
  const ph = await passHash();
  if (!ph) return json({ error: "Le mot de passe ADMIN_PASSWORD n'est pas configuré (10 caractères minimum)." }, 503);

  const ip = await ipHash(req);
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

    const { data: rev } = await db.from("admin_state").select("value").eq("key", "revoked_before").maybeSingle();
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
        const now = Date.now();
        const { count: devices } = must(await db.from("devices").select("mac", { count: "exact", head: true }));
        const { data: inTrial } = must(await db.from("devices").select("mac")
          .gt("trial_ends_at", new Date(now).toISOString()));
        const { data: lic } = must(await db.from("licenses").select("mac, plan, status, expires_at, source, auto_renew"));
        const { data: devs } = must(await db.from("devices").select("platform"));
        const { data: pays } = must(await db.from("payments").select("amount_cents, created_at, plan"));
        const { data: arch } = must(await db.from("payments_archive").select("amount_cents, paid_at"));
        const active = (lic ?? []).filter((l) => isActive(l, now));
        const licensed = new Set((lic ?? []).map((l) => l.mac));
        const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
        const year = new Date(month); year.setMonth(0);
        const all = [
          ...(pays ?? []).map((p) => ({ c: p.amount_cents, d: new Date(p.created_at), plan: p.plan })),
          ...(arch ?? []).map((p) => ({ c: p.amount_cents, d: new Date(p.paid_at), plan: null })),
        ];
        const sum = (f: (x: { c: number; d: Date; plan: string | null }) => boolean) =>
          all.filter(f).reduce((a, x) => a + x.c, 0);
        const platforms: Record<string, number> = {};
        for (const d of devs ?? []) {
          const p = String(d.platform || "inconnu").split(/[ /]/)[0].toLowerCase();
          platforms[p] = (platforms[p] ?? 0) + 1;
        }
        return json({
          devices: devices ?? 0,
          // Essai en cours = date d'essai pas finie et aucune licence.
          trials: (inTrial ?? []).filter((d) => !licensed.has(d.mac)).length,
          active: active.length,
          paying: active.filter((l) => ["stripe", "apple", "google"].includes(l.source)).length,
          gifted: active.filter((l) => l.source === "gift").length,
          lifetime: active.filter((l) => l.plan === "lifetime").length,
          renewing: active.filter((l) => l.auto_renew).length,
          expired: (lic ?? []).length - active.length,
          bySource: active.reduce((a: Record<string, number>, l) => ({ ...a, [l.source]: (a[l.source] ?? 0) + 1 }), {}),
          platforms,
          revenueMonth: sum((x) => x.d >= month),
          revenueYear: sum((x) => x.d >= year),
          revenueTotal: sum(() => true),
          revenueLifetime: sum((x) => x.plan === "lifetime"),
          refunds: -sum((x) => x.c < 0),
        });
      }

      case "payments": {
        const { data } = must(await db.from("payments").select("id, mac, plan, amount_cents, currency, created_at")
          .order("created_at", { ascending: false }).limit(100));
        return json({ payments: data ?? [] });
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
        const err = await grantAccess(mac, months, note);
        if (err === "already_subscribed") return json({ error: "Cet appareil a un abonnement payant actif." }, 400);
        if (err === "already_lifetime") return json({ error: "Cet appareil a déjà un accès à vie." }, 400);
        await audit("grant", mac, { months, note });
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
        let query = db.from("dashboard").select("*").limit(200);
        if (q) query = query.ilike("mac", `%${q}%`);
        if (filter === "gift") query = query.eq("source", "gift");
        if (filter === "paid") query = query.in("source", ["stripe", "apple", "google"]);
        if (filter === "expired") query = query.eq("status", "expired");
        const { data } = must(await query);
        return json({ devices: data ?? [] });
      }

      case "history": {
        const mac = String(body.mac ?? "").toUpperCase().trim();
        if (!MAC.test(mac)) return json({ error: "Identifiant d'appareil invalide" }, 400);
        const [d, l, p, r, s, a] = await Promise.all([
          db.from("devices").select("mac, platform, created_at, last_seen_at, trial_ends_at").eq("mac", mac).maybeSingle(),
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

      case "audit": {
        const { data } = must(await db.from("admin_audit").select("action, target, detail, created_at")
          .order("created_at", { ascending: false }).limit(150));
        return json({ entries: data ?? [] });
      }

      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
