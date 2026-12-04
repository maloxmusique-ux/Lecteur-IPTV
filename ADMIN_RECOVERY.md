# Récupération de l'accès administrateur

La récupération remplace l'UUID autorisé par celui d'un autre compte. Elle ne peut **pas** se faire
depuis l'app ni depuis les fonctions serveur : seulement par le propriétaire du projet Supabase,
dans l'éditeur SQL du tableau de bord. Protège ce compte Supabase avec son propre MFA.

## Cas 1 : mot de passe oublié
Pas besoin de récupération. Supabase > Authentication > Users > ton compte > « Send password
recovery », ou le lien « mot de passe oublié » si tu en ajoutes un. L'UUID ne change pas.

## Cas 2 : téléphone TOTP perdu, compte intact
1. Supabase > Authentication > Users > ton compte > supprimer le facteur TOTP (Multi-Factor).
2. Dans Canalix, reconnecte-toi : l'app propose d'ajouter un nouveau TOTP.

Entre les deux, le tableau de bord refuse l'accès (`mfa_required`), ce qui est voulu. L'UUID ne
change pas, donc pas de récupération SQL.

## Cas 3 : compte perdu ou compromis (nouveau compte)
1. Créer le nouveau compte (Authentication > Users > Add user > Send invitation), ouvrir le lien.
2. Te connecter une fois dans Canalix avec ce compte et ajouter le TOTP. L'accès est refusé à ce
   stade : c'est normal, le compte n'est pas encore autorisé.
3. Récupérer son UUID : Authentication > Users > colonne UID.
4. SQL Editor, en remplaçant les deux valeurs :
```sql
select public.admin_recover(
  'NOUVEL-UUID'::uuid,
  'nouvelle.adresse@exemple.ca',
  'JE REMPLACE L ADMINISTRATEUR CANALIX'
);
```
5. La fonction refuse si :
   - la phrase de confirmation n'est pas exacte ;
   - le courriel du compte n'est pas vérifié ;
   - le compte n'a pas de TOTP vérifié ;
   - aucun administrateur n'a jamais été initialisé.
6. En cas de succès :
   - toutes les sessions administrateur existantes sont révoquées ;
   - le journal note « Administrateur remplacé (récupération) » avec l'ancien et le nouvel UUID.
7. Si l'ancien compte est compromis : le supprimer ou le bloquer dans Authentication > Users.
8. Mettre `ADMIN_EMAIL` à jour (informatif : il ne sert qu'à l'initialisation, déjà verrouillée).

Il n'existe aucun autre moyen de changer l'administrateur : pas de code universel, pas de
réinitialisation depuis l'app, pas de deuxième administrateur.
