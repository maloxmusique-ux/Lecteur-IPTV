// Autorisation de l'administrateur unique (V3.2).
//
// Chaque appel du tableau de bord porte le jeton de session Supabase Auth de
// l'administrateur (en-tete Authorization: Bearer). Le serveur :
//  1. fait valider le jeton par Supabase Auth (signature, expiration,
//     compte existant) : getUser ;
//  2. verifie que le jeton appartient bien a ce compte et a ete obtenu avec
//     le TOTP (aal2) ;
//  3. demande a la base (admin_authorize) si cet UUID est l'administrateur
//     enregistre, courriel verifie, TOTP verifie, session encore ouverte et
//     non revoquee.
// Une erreur a n'importe quelle etape = refus (jamais d'acces par defaut).
// Un courriel ecrit dans un profil n'est jamais une preuve : seul l'UUID
// enregistre dans admin_identity compte.

export interface AuthUser {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
}
export interface Claims {
  sub: string;
  session_id: string;
  aal: string;
  iat: number;
  exp: number;
}
export interface AuthDeps {
  getUser(jwt: string): Promise<AuthUser | null>;
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}
export type AuthResult =
  | { ok: true; user: AuthUser; claims: Claims }
  | { ok: false; reason: string; user?: AuthUser; claims?: Claims };

/** Lit les champs du jeton SANS le croire : sa validite est verifiee par
 *  Supabase Auth (getUser) avant tout usage. */
export function jwtClaims(jwt: string): Claims | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const b = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const c = JSON.parse(atob(b + "=".repeat((4 - (b.length % 4)) % 4)));
    if (typeof c.sub !== "string" || typeof c.session_id !== "string" || typeof c.iat !== "number") return null;
    return { sub: c.sub, session_id: c.session_id, aal: String(c.aal ?? ""), iat: c.iat, exp: Number(c.exp ?? 0) };
  } catch (_) {
    return null;
  }
}

export function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

/** Identite seule (jeton valide), sans exiger d'etre l'administrateur. */
export async function identify(deps: AuthDeps, jwt: string): Promise<AuthResult> {
  if (!jwt) return { ok: false, reason: "no_token" };
  const claims = jwtClaims(jwt);
  if (!claims) return { ok: false, reason: "bad_token" };
  let user: AuthUser | null;
  try {
    user = await deps.getUser(jwt);
  } catch (_) {
    return { ok: false, reason: "unavailable" };
  }
  if (!user) return { ok: false, reason: "bad_token" };
  if (user.id !== claims.sub) return { ok: false, reason: "bad_token" };
  if (claims.exp && claims.exp * 1000 < Date.now()) return { ok: false, reason: "bad_token" };
  return { ok: true, user, claims };
}

export async function authorize(deps: AuthDeps, jwt: string): Promise<AuthResult> {
  const who = await identify(deps, jwt);
  if (!who.ok) return who;
  const { user, claims } = who;
  if (!user.email_confirmed_at) return { ok: false, reason: "email_not_verified", user, claims };
  if (claims.aal !== "aal2") return { ok: false, reason: "mfa_required", user, claims };
  let res: { data: unknown; error: { message?: string } | null };
  try {
    res = await deps.rpc("admin_authorize", { p_user_id: user.id, p_session_id: claims.session_id, p_iat: claims.iat });
  } catch (_) {
    return { ok: false, reason: "unavailable", user, claims };
  }
  if (res.error) return { ok: false, reason: "unavailable", user, claims };
  if (res.data !== "ok") return { ok: false, reason: typeof res.data === "string" ? res.data : "unavailable", user, claims };
  return { ok: true, user, claims };
}

/** Code HTTP et message pour un refus (rien qui aide un intrus). */
export function refusal(reason: string): { status: number; error: string } {
  switch (reason) {
    case "unavailable":
      return { status: 503, error: "Service momentanément indisponible. Réessaie plus tard." };
    case "no_token":
    case "bad_token":
    case "session_revoked":
      return { status: 401, error: "session" };
    case "mfa_required":
      return { status: 403, error: "mfa_required" };
    default:
      return { status: 403, error: "Accès refusé." };
  }
}
