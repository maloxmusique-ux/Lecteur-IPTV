import 'package:shared_preferences/shared_preferences.dart';

import 'vault.dart';

/// Etat des identifiants enregistres (sources IPTV, relais).
enum CredentialStatus {
  /// Rien d'anormal.
  ok,

  /// Donnees chiffrees illisibles (cle perdue). Conservees intactes sous
  /// `<cle>_unreadable` ; jamais effacees sans action de l'utilisateur.
  unreadable,

  /// Anciennes donnees en clair qui n'ont pas pu etre chiffrees (stockage
  /// securise indisponible). Laissees telles quelles.
  plainLegacy,
}

class CredentialLoad {
  final String? plain;
  final CredentialStatus status;
  const CredentialLoad(this.plain, this.status);
}

/// Lecture et ecriture d'une valeur secrete dans les preferences, toujours
/// chiffree par le coffre. Regles :
/// - jamais d'ecriture en clair ;
/// - une ancienne valeur en clair n'est remplacee qu'apres un chiffrement
///   verifie (relu et compare) ;
/// - une valeur illisible est copiee de cote AVANT toute nouvelle ecriture ;
/// - l'utilisateur peut choisir de ne rien memoriser (`vault_no_persist`).
class CredentialStore {
  final SharedPreferences prefs;
  final String key;
  CredentialStore(this.prefs, this.key);

  static const noPersistKey = 'vault_no_persist';
  String get lostKey => '${key}_unreadable';

  /// L'utilisateur a choisi de ne pas memoriser ses identifiants.
  static bool userOptOut(SharedPreferences p) => p.getBool(noPersistKey) ?? false;

  /// Les identifiants seront-ils enregistres ?
  bool get willPersist => Vault.canPersist && !userOptOut(prefs);

  bool get hasLost => prefs.getString(lostKey) != null;

  Future<CredentialLoad> load() async {
    final raw = prefs.getString(key);
    if (raw == null) {
      return CredentialLoad(null, hasLost ? CredentialStatus.unreadable : CredentialStatus.ok);
    }
    String plain;
    try {
      plain = Vault.decrypt(raw);
    } on VaultUnavailable {
      await _setAside(raw);
      return const CredentialLoad(null, CredentialStatus.unreadable);
    } on VaultKeyLost {
      await _setAside(raw);
      return const CredentialLoad(null, CredentialStatus.unreadable);
    }
    // La cle est revenue : la copie de cote est identique, plus utile.
    if (prefs.getString(lostKey) == raw) await prefs.remove(lostKey);
    if (!Vault.isEncrypted(raw)) {
      // Ancienne version en clair : chiffrer, verifier, puis remplacer.
      if (!willPersist) return CredentialLoad(plain, CredentialStatus.plainLegacy);
      try {
        await prefs.setString(key, Vault.encryptVerified(plain));
      } catch (_) {
        return CredentialLoad(plain, CredentialStatus.plainLegacy);
      }
    }
    return CredentialLoad(plain, hasLost ? CredentialStatus.unreadable : CredentialStatus.ok);
  }

  Future<void> _setAside(String raw) async {
    if (prefs.getString(lostKey) == null) await prefs.setString(lostKey, raw);
  }

  /// Enregistre (chiffre). Faux si rien n'a ete enregistre (memoire seulement).
  Future<bool> save(String plain) async {
    if (!willPersist) return false;
    final String enc;
    try {
      enc = Vault.encryptVerified(plain);
    } on VaultUnavailable {
      return false;
    }
    return prefs.setString(key, enc);
  }

  /// Nouvel essai de lecture des donnees mises de cote (la cle est revenue,
  /// par exemple apres le deverrouillage du trousseau). Null si toujours
  /// illisible.
  String? tryRecover() {
    final raw = prefs.getString(lostKey);
    if (raw == null) return null;
    try {
      return Vault.decrypt(raw);
    } catch (_) {
      return null;
    }
  }

  /// Efface les donnees illisibles (action explicite de l'utilisateur).
  Future<void> discardLost() => prefs.remove(lostKey);

  /// Oublie la valeur enregistree (l'app garde ce qu'elle a en memoire).
  Future<void> forget() => prefs.remove(key);
}
