// Limites de requetes. Regle V3.2 : une erreur de la base n'est JAMAIS une
// autorisation. Seule la reponse `true` de hit_rate_limit laisse passer.

export type LimitResult = "ok" | "limited" | "unavailable";

/** Appel RPC minimal (le client Supabase, ou un faux dans les tests). */
export type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;

export interface Limit {
  key: string;
  limit: number;
  windowSeconds: number;
}

/** Verifie toutes les limites, dans l'ordre. "unavailable" des qu'une
 *  verification echoue (erreur SQL, exception reseau, reponse inattendue) :
 *  l'appelant refuse alors la requete avec 503. */
export async function checkLimits(rpc: Rpc, limits: Limit[]): Promise<LimitResult> {
  for (const l of limits) {
    let res: { data: unknown; error: { message?: string } | null };
    try {
      res = await rpc("hit_rate_limit", { p_key: l.key, p_limit: l.limit, p_window_seconds: l.windowSeconds });
    } catch (_) {
      logUnavailable("exception");
      return "unavailable";
    }
    if (res.error) {
      logUnavailable("erreur SQL");
      return "unavailable";
    }
    if (res.data === false) return "limited";
    if (res.data !== true) {
      logUnavailable("reponse inattendue");
      return "unavailable";
    }
  }
  return "ok";
}

// Journal sans cle, adresse ni message d'erreur brut (qui peut contenir
// des details de connexion).
function logUnavailable(kind: string) {
  console.error(`limite de requetes indisponible (${kind}) : requete refusee`);
}
