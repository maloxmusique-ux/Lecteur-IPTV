# Rentabilité après frais

Prix ($ CA) : mensuel 2,99, 3 mois 7,99, 6 mois 12,99, annuel 19,99, à vie **199,00** (paiement unique, depuis la V3.2 ; 39,99 avant).

Hypothèses (à confirmer) :
- Prix affichés avant taxes ; les taxes (TPS, TVQ, TVH) sont perçues en plus et reversées
  par Apple et Google pour leurs ventes. Pour Stripe, l'inscription aux taxes devient
  obligatoire au delà de 30 000 $ de ventes sur 4 trimestres (petit fournisseur) : à valider
  avec un comptable.
- Apple : Small Business Program, commission 15 % (inscription à faire). Sans ce programme :
  30 % la 1re année d'un abonnement.
- Google : 15 % sur les abonnements et sur le premier million de revenus.
- Stripe Canada (tarif standard, vérifié le 2 décembre 2026 sur stripe.com/en-ca/pricing) :
  2,9 % + 0,30 $ par paiement par carte canadienne, + 0,8 % pour une carte étrangère,
  + 2 % s'il y a conversion de devise, Stripe Billing 0,7 % sur les abonnements,
  15 $ par contestation. Stripe Tax en plus si activé (0,5 % sans code).

## Montant net par vente

| Forfait | Prix | Stripe (carte canadienne) | Stripe (carte étrangère) | Apple / Google à 15 % | Apple à 30 % |
|---|---|---|---|---|---|
| Mensuel | 2,99 | 2,58 | 2,56 | 2,54 | 2,09 |
| 3 mois | 7,99 | 7,40 | 7,34 | 6,79 | 5,59 |
| 6 mois | 12,99 | 12,22 | 12,12 | 11,04 | 9,09 |
| Annuel | 19,99 | 18,97 | 18,81 | 16,99 | 13,99 |
| À vie | 199,00 | 192,93 | 191,34 | 169,15 | 139,30 |

Calcul Stripe abonnement : prix − (2,9 % × prix + 0,30) − 0,7 % × prix. À vie : sans Billing.

## Par mois d'accès

| Forfait | Net Stripe / mois | Net 15 % / mois |
|---|---|---|
| Mensuel | 2,58 | 2,54 |
| 3 mois | 2,47 | 2,26 |
| 6 mois | 2,04 | 1,84 |
| Annuel | 1,58 | 1,42 |

Le mensuel à 2,99 perd 13,7 % en frais Stripe à cause des 0,30 $ fixes ; le 3 mois en perd 7,4 %.
L'accès à vie à 199,00 $ équivaut à environ 75 mois de mensuel (Stripe, un peu plus de 6 ans) ou
67 mois (boutiques), et à environ 10 ans d'annuel : il n'est rentable pour le client que s'il garde
Canalix très longtemps. C'est une offre haut de gamme, plus une offre de volume.
(À 39,99 $, l'ancien prix, c'était environ 15 mois de mensuel.)

## Coûts fixes

| Poste | Coût |
|---|---|
| Apple Developer Program | 99 $ US par an (compte de Danielle) |
| Google Play Console | 25 $ US, une seule fois |
| Supabase | Gratuit au départ ; Pro 25 $ US par mois quand les limites gratuites sont dépassées (la base est petite : quelques Ko par appareil) |
| Nom de domaine canalixtv.com | environ 20 à 30 $ par an |
| Samsung, LG | Comptes vendeurs gratuits |
| GitHub Actions | Gratuit pour un dépôt public ; quotas limités pour un dépôt privé (macOS coûte 10 fois plus de minutes) |

Point mort approximatif (Supabase Pro + Apple, environ 50 $ CA par mois) : une vingtaine
d'abonnés mensuels, ou environ 32 annuels par an.

## Remarques

- Une contestation Stripe coûte 15 $ en plus du remboursement : un faible taux compte.
- Les remboursements faits par Apple ou Google ne coûtent pas de frais supplémentaires, mais
  l'accès est retiré automatiquement (notifications V2).
- Ce document n'est pas un avis fiscal ni financier ; à valider avec un comptable.
