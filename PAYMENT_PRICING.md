# Prix et paiements (V3.2)

## Forfaits, en dollars canadiens

| Forfait | Prix | Type | Changé en V3.2 ? |
|---|---|---|---|
| 1 mois | 2,99 $ CA | Abonnement, tous les mois | Non |
| 3 mois | 7,99 $ CA | Abonnement, tous les 3 mois | Non |
| 6 mois | 12,99 $ CA | Abonnement, tous les 6 mois | Non |
| 12 mois | 19,99 $ CA | Abonnement, tous les 12 mois | Non |
| **À vie** | **199,00 $ CA** | **Paiement unique** | **Oui (39,99 $ avant)** |

Le prix s'écrit maintenant avec la devise dans l'app et sur la télé :
- « 199,00 $ CA » en français ;
- « CA$199.00 » en anglais ;
- « 199,00 $ CAD » en espagnol ;
- « CA$ 199,00 » en portugais.

Sur iPhone et Android, l'app affiche le prix renvoyé par l'App Store ou Google Play (dans le format
de la boutique) ; ailleurs, le prix de Canalix.

## Où le prix est défini (code)

| Endroit | Rôle |
|---|---|
| `lib/config/brand.dart` (`Plan.lifetime`, 19900) | Prix affiché dans l'app (Stripe) |
| `tv/js/app.js` (`PLANS`) | Prix affiché sur Samsung et LG |
| `supabase/functions/_shared/common.ts` (`PLAN_CENTS`) | Prix attendu par le serveur |
| `priceProblem()` (même fichier) | Le serveur refuse de vendre si le prix Stripe configuré n'est pas exactement 19 900 cents CAD, paiement unique, prix actif |

Un test vérifie que l'app, la télé et le serveur ont les mêmes montants.

**Le prix facturé ne vient jamais de l'app** : Stripe facture le Price ID du secret
`STRIPE_PRICE_LIFETIME`, Apple et Google facturent le prix réglé dans leur console. C'est pour
cela que les 3 réglages ci-dessous sont obligatoires. Je ne peux pas les faire d'ici : je n'ai
accès ni à Stripe, ni à App Store Connect, ni à la Play Console.

## Ce que tu dois faire

### 1. Stripe
1. Catalogue de produits > produit Canalix > **Ajouter un prix** : 199,00, CAD, **Ponctuel** (pas récurrent).
2. Copier son identifiant `price_...`.
3. Supabase > Edge Functions > Secrets : remplacer `STRIPE_PRICE_LIFETIME` par ce nouvel identifiant.
4. **Archiver** l'ancien prix de 39,99 $ (ne pas le supprimer : les anciens paiements y restent liés).
5. Vérifier : dans Canalix sur Android ou Windows, « À vie » ouvre une page Stripe à 199,00 $ CA.
   Si le secret pointe encore vers l'ancien prix, l'achat est refusé (`price_misconfigured`) au lieu
   de facturer 39,99 $. Le tableau de bord (onglet Technique) indique si le secret existe.

### 2. App Store Connect
1. App > Monétisation > Achats intégrés > `canalix_lifetime` > Prix : **199,00 $ CA**, Canada comme pays de base.
2. Vérifier que le palier 199,00 $ CA existe bien dans la liste d'Apple. S'il n'existe que
   199,99 $, choisis et dis-le moi : l'app et le serveur devront être changés pour le même montant.
3. Laisser Apple calculer les autres pays, ou les régler à la main.
4. Le produit reste « non consommable » : les clients qui l'ont acheté le gardent et peuvent le restaurer.

### 3. Google Play Console
1. Monétiser > Produits > Produits intégrés > `canalix_lifetime` > Prix : **199,00 $ CA**.
2. Enregistrer et activer.

## Clients qui ont payé 39,99 $
Leur accès reste à vie :
- la licence ne contient aucun prix (plan `lifetime`, sans date de fin) ;
- Apple et Google gardent l'achat non consommable, et « Restaurer mes achats » fonctionne toujours ;
- les paiements Stripe déjà enregistrés gardent leur montant de 39,99 $, que les revenus du tableau de bord comptent tel quel.

## Remboursements et contestations
- Stripe, remboursement complet ou contestation **du paiement à vie** : accès retiré.
- Stripe, remboursement d'un **ancien paiement mensuel** après un achat à vie : l'accès à vie est
  gardé, et le journal le note. Si le paiement est introuvable, l'accès est gardé et le journal
  affiche « Remboursement à examiner ». Correction V3.2 : avant, n'importe quel remboursement
  retirait l'accès à vie.
- Remboursement partiel Stripe : geste commercial, accès gardé.
- Apple et Google : notification de remboursement, achat marqué retiré, accès coupé (inchangé).

## Tests
Voir TEST_REPORT_V3_2.md :
- mêmes prix dans l'app, la télé et le serveur ;
- prix Stripe refusé si 39,99 $, autre devise, récurrent ou archivé ;
- règle des remboursements.

Non testé : un vrai paiement à 199 $ (aucun accès aux comptes Stripe, Apple, Google).

Rentabilité : RENTABILITE_V2.md (mis à jour). Net par vente à vie :
- Stripe, carte canadienne : 192,93 $ ;
- boutiques à 15 % : 169,15 $.
