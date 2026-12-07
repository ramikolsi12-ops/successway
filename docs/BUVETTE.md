# Buvette, stock, photocopies et caisse

Le menu **Buvette** comporte sept sections : tableau de bord, stock, achats, ventes, photocopies, pertes et produits défectueux, caisse. Tous les comptes actifs de l’application disposent des mêmes droits. Chaque opération conserve son utilisateur. Les paiements des professeurs restent entièrement séparés.

## Première utilisation

1. Dans **Stock → Nouveau produit**, créer les catégories puis les produits. Choisir **Destiné à la vente** ou **Consommable du centre**, l’unité, le seuil d’alerte et, pour les marchandises, le prix de vente. Aucun produit de démonstration n’est créé.
2. Pour des marchandises déjà présentes, utiliser **Stock initial**. Saisir la quantité, le coût total ou le coût unitaire, la date et éventuellement un commentaire. La reprise doit précéder les achats et utilisations du même produit. Elle crée un lot valorisé, sans sortie de caisse ni nouvelle dépense.
3. Dans **Caisse**, saisir le solde physique de départ. Un seul solde initial actif est autorisé. Ce solde n’est ni du chiffre d’affaires ni du bénéfice.
4. Dans **Photocopies → Configurer les tarifs**, définir les prix par page noir et blanc et couleur. Les tarifs ne sont pas préremplis avec des montants de démonstration.
5. Enregistrer les achats, puis les ventes, photocopies, consommations ou pertes. Les dates et heures suivent **Africa/Tunis**. Les opérations antérieures sont possibles ; une date future est refusée.

Le catalogue reste modifiable et désactivable. Les produits déjà utilisés conservent leur type et leur unité pour préserver le sens des quantités historiques. Un produit peut être renommé et son tarif de vente modifié ; les pièces antérieures conservent leur nom et prix appliqués. Un réapprovisionnement utilise le produit existant, avec un nouveau lot. Les catégories et noms sont normalisés pour éviter les doublons de casse et d’accents.

## Achats et valorisation FIFO

Un achat contient plusieurs produits, marchandises et consommables dans le même document, avec fournisseur et commentaire facultatifs. Le bouton **Créer un nouveau produit** est disponible pendant la saisie d’un achat. Chaque ligne possède une quantité et un coût total ; le mode **Coût unitaire** calcule ce total. Un nouveau prix de vente peut être indiqué pour une marchandise ; laisser ce champ vide conserve le prix courant.

Le total de l’achat sort une seule fois de la caisse. Chaque ligne constitue un lot séparé. Les ventes, pertes et consommations utilisent les lots les plus anciens disponibles à la date de l’opération. Une vente ne peut pas utiliser un achat futur. Les quantités de stock acceptent trois décimales, utiles pour des fractions de paquets ou de consommables ; les pages de photocopie doivent être entières.

Les coûts monétaires sont conservés au millime. Le coût unitaire affiché est un quotient calculé ; le coût total initial du lot reste la référence exacte. Pour un coût non divisible, le système arrondit l’épuisement cumulé du lot, ce qui conserve exactement son coût total. Exemple : un lot de trois unités à 1 DT affecte successivement 0,333, 0,334 et 0,333 DT. Un lot épuisé n’a ni quantité ni valeur résiduelle.

Dans **Stock**, cliquer sur le nom d’un produit ouvre ses lots, dates d’entrée, quantités et valeurs initiales/restantes. Le coût moyen affiché informe sur le stock restant ; les calculs de ventes utilisent les vrais lots FIFO. Le statut est **Disponible**, **Stock faible** lorsque la quantité est inférieure ou égale au seuil, **Terminé** à zéro, ou **Inactif**. Les quantités et valeurs du stock ne se modifient jamais directement.

## Ventes et photocopies

**Vente rapide** permet de chercher les produits, ajouter des lignes, indiquer les quantités, vérifier les prix et encaisser en espèces. Les consommables sont exclus des ventes, y compris côté serveur. Le prix appliqué à chaque ligne est conservé dans la pièce. Le stock est contrôlé lors de la validation, même si deux personnes vendent simultanément.

Une opération de photocopies peut réunir des pages noir et blanc et couleur. Laisser le nombre de pages à zéro pour le type inutilisé. Le prix courant est proposé et le montant réellement appliqué reste conservé. Le papier, l’encre et le toner sont achetés comme consommables ; leur utilisation se déclare manuellement depuis **Stock → Consommer**. Les photocopies n’épuisent pas automatiquement ces consommables.

Les commandes utilisent des clés d’idempotence stables lors d’une reprise réseau. Le serveur n’enregistre pas deux ventes pour la même soumission. Un même identifiant réutilisé avec des données différentes est refusé.

## Consommations, pertes et dépenses

**Consommer** diminue le stock d’un consommable. Son achat est déjà une dépense ; la consommation ne crée ni deuxième dépense ni mouvement de caisse.

L’action **Perte** avec l’icône corbeille déclare un produit périmé, endommagé, défectueux, perdu, jeté ou une autre perte. Elle demande une quantité, un motif, une date et une confirmation, sans supprimer le produit. La valeur de perte suit les lots FIFO. Une perte de marchandise diminue le bénéfice net ; une perte de consommable déjà dépensé est affichée séparément et ne le diminue pas une seconde fois. Aucune perte ne génère de nouvelle sortie de caisse.

Dans **Caisse**, distinguer **Ajouter de l’argent**, **Retirer de l’argent** et **Enregistrer une dépense**. Un apport ou retrait est un transfert de trésorerie, sans effet sur le bénéfice. Une dépense diverse est une charge commerciale. Un motif est obligatoire. Un solde négatif reste visible : il signale que les fonds physiques ou mouvements de départ doivent être rapprochés, sans inventer automatiquement un apport.

## Calculs et périodes

| Indicateur | Calcul |
| --- | --- |
| Caisse | Solde initial + ventes + photocopies + apports − achats − retraits − dépenses diverses, avec contre-écritures de correction |
| Chiffre d’affaires | Ventes de produits + photocopies |
| Bénéfice brut | Chiffre d’affaires − coût FIFO des marchandises vendues |
| Bénéfice net | Bénéfice brut − achats de consommables − dépenses diverses − pertes de marchandises |
| Valeur du stock | Coût exact restant de chaque lot, sommé séparément pour marchandises et consommables |

Les achats de marchandises non vendues ne sont pas entièrement déduits du bénéfice : ils restent en stock. Les reprises de stock et de caisse ne créent aucun revenu. Les pertes de consommables ne sont pas redéduites du bénéfice.

Par défaut, le tableau de bord présente le mois courant. Les périodes proposées sont aujourd’hui, semaine courante commençant lundi, mois courant, mois précédent, année courante, depuis le début et dates personnalisées. Les graphiques suivent la période choisie : ventes quotidiennes, chiffre d’affaires et bénéfice mensuels, revenus/dépenses payées, répartition des revenus, meilleures ventes et pertes.

La **caisse actuelle** et les **stocks actuels** restent globaux, même pour une période passée. La caisse de début et de fin de période tient compte des mouvements antérieurs pertinents. Les autres filtres sous l’historique ciblent ses lignes ; ils ne changent pas les indicateurs de période ni les stocks actuels.

## Corrections et historique

L’historique se filtre par dates, type d’opération, état, produit, utilisateur, motif de perte et recherche. **Détails** affiche la pièce, ses lignes, sa valorisation et les versions de calcul FIFO. **Corriger l’opération** crée un remplacement avec confirmation et motif obligatoire. **Annuler l’opération** conserve l’original, sa date, son auteur, ses quantités et ses prix.

Une opération financière annulée reçoit une contre-écriture de caisse. Le remplacement éventuel reçoit sa propre écriture. Ces écritures sont rattachées aux dates des opérations pour recalculer les périodes concernées ; les dates réelles d’enregistrement et l’auteur de la correction restent conservés. Une modification de caisse doit donc toujours passer par une opération motivée, jamais par un changement direct du solde.

Les opérations actives sont rejouées chronologiquement pour recalculer le FIFO. Une saisie antérieure ou une correction peut changer la valorisation d’une vente ultérieure. Le calcul précédent reste dans une révision immuable avec l’utilisateur, le motif et l’opération ayant provoqué le recalcul. Un changement de prix du catalogue seul ne change jamais une vente passée.

L’annulation ou la réduction d’un achat déjà utilisé est refusée si elle rend le stock négatif à un moment de l’historique. L’opération, la caisse et les audits restent alors inchangés. Les corrections ne rétablissent pas automatiquement un ancien prix du catalogue : le tarif courant se gère depuis **Modifier le produit**.

## Architecture et validation

Le registre utilise des modèles dédiés : `BuvetteCategory`, `BuvetteProduct`, `BuvetteCopyRate`, `BuvetteOperation` et ses lignes, `BuvetteStockLot`, `BuvetteOperationRevision`, `BuvetteStockMovement`, `BuvetteCashMovement`, `BuvetteCorrection`, `BuvetteCommand`. Les achats, ventes, reprises, consommations, pertes et photocopies sont des documents typés dans le même registre, avec leurs lignes et contraintes adaptées.

Les écritures métier et financières sont transactionnelles sous un verrou PostgreSQL réservé à la buvette, indépendant du verrou des paiements des professeurs. Les révisions inchangées ne sont pas dupliquées et seuls les lots modifiés sont mis à jour. Le rejeu FIFO utilise des files par produit. Les contrôles SQL empêchent notamment un stock négatif, un cache de stock divergent, un mouvement de caisse sans source et la réécriture des documents historiques.

Les pages et API utilisent les mêmes contrôles de session active que le centre ; les mutations vérifient l’origine et valident le JSON. L’interface reçoit des montants normalisés, jamais de hachage de mot de passe. Aucun rôle supplémentaire n’est ajouté. Aucun test Playwright ou navigateur automatisé n’est prévu. Les résultats réels des vérifications sont consignés dans [VERIFICATION.md](VERIFICATION.md).

La migration additive `20261207001000_buvette` est la onzième migration. Aucun secret supplémentaire n’est nécessaire. Voir [DEPLOYMENT.md](../DEPLOYMENT.md#module-buvette--mise-à-jour-non-destructive) pour la préparation de production ; aucun déploiement automatique n’est autorisé par cette phase.
