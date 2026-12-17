# Gestion financière privée

Cette rubrique ajoute six vues : Vue d’ensemble, Centre de formation, Logement, Agriculture, Apports personnels et Dette globale. Elle ne remplace ni les paiements des professeurs ni la buvette. Les contributeurs ne sont pas des utilisateurs de l’application.

## Accès au propriétaire

Les comptes actuels sont des `AdminUser` sans distinction de rôle. Aucun identifiant ou nom affiché ne permet de reconnaître sûrement le propriétaire. La nouvelle capacité `PrivateFinanceGrant` est donc vide après migration. Aucun compte, mot de passe, jeton ou droit existant n’est modifié. Un seul compte peut posséder cette capacité active, accordée explicitement depuis l’outil serveur. Les nouvelles pages, API et services la vérifient en base ; la secrétaire conserve toutes les fonctionnalités préexistantes.

En local, après sauvegarde et migration de la base choisie, utiliser l’environnement habituel du projet et remplacer l’identifiant par celui du propriétaire :

```powershell
npm.cmd exec dotenv -- -e .env -- node node_modules/tsx/dist/cli.mjs scripts/docker/private-finance-access.ts --identifier administrateur --confirm-identifier administrateur --database-name centre_formation --grant
```

Le nom après `--database-name` doit être exactement celui de la base configurée. Ne pas modifier `.env` pour contourner le contrôle. La procédure Docker, la sauvegarde et le test de restauration sont détaillés dans [DEPLOYMENT.md](../DEPLOYMENT.md#gestion-financière-privée--migration-et-déploiement-manuel). Pour révoquer, remplacer `--grant` par `--revoke`. Un transfert exige d’abord une révocation explicite. Cet outil ne crée aucun compte.

## Sources et calculs

Les calculs sont centralisés côté serveur, avec Decimal, trois décimales pour les DT et arrondi HALF_UP du seul pourcentage visuel. Les graphiques convertissent uniquement leurs dimensions en nombres ; les montants affichés restent les chaînes décimales exactes calculées par le serveur.

| Élément | Source et règle |
| --- | --- |
| Encaissements du centre | `ProfessorPayment` valide, à la date effective `paymentDate`, sans duplication dans le registre privé |
| Charges du centre | Dépenses manuelles générales + paiements réels de salaire aux dates de versement |
| Séances après charges du centre | Encaissements − salaires payés − dépenses générales |
| Buvette | Bénéfice net existant, avec le même calcul canonique que ses pages : revenus − coût FIFO des marchandises vendues − achats de consommables − dépenses − pertes de marchandises |
| Logement | Revenus reçus − dépenses payées ; personne logée obligatoire pour chaque revenu, mois concerné facultatif |
| Agriculture | Revenus reçus − dépenses payées ; pertes conservées avec leur signe |
| Bénéfice net global | Séances après charges + buvette + logement + agriculture |
| Apports personnels | Fonds neufs non remboursables, confirmés comme distincts d’un prêt et de bénéfices déjà comptés |
| Nouvelles dettes | Obligations supplémentaires confirmées comme non déjà déduites des résultats ; aucun revenu ou frais automatique |

Le sous-total « Centre avec buvette » est informatif : il n’est pas ajouté une seconde fois au bénéfice global. Les soldes de caisse, fonds initiaux, achats de stock de marchandises et entrées/sorties manuelles de caisse ne deviennent pas des bénéfices supplémentaires. Les dépenses de buvette restent saisies dans la buvette ; ne pas les ressaisir comme charges générales du centre.

Les impayés des professeurs sont affichés à titre informatif. Ni ces impayés ni le salaire prévu non payé ne créent automatiquement une dette globale. Aucune caisse supplémentaire n’est créée.

## Salaire

1. Dans **Centre de formation → Salaire par défaut**, choisir le premier mois et le montant habituel. Aucun montant de démonstration n’est installé.
2. Pour un changement permanent, ajouter un défaut avec son mois de prise d’effet. Les mois antérieurs et les exceptions existantes restent applicables.
3. Pour un seul mois, utiliser **Exception d’un mois**. Le mois suivant reprend le défaut effectif. L’option de retour au défaut conserve l’historique de l’exception.
4. Enregistrer les paiements partiels ou **Payer le reste**. Le serveur contrôle le reste dû sous verrou transactionnel, y compris lors de requêtes concurrentes.

Les mois sont calculés à la lecture, sans créer de duplicata ni de paiement automatique. Le tableau indique le montant prévu par défaut, l’exception appliquée, le montant payé pour ce mois, le reste, la note et le statut. Un paiement du salaire de janvier versé en février est une dépense financière de février. Le tableau de janvier continue de montrer le versement affecté à son salaire. L’historique dédié affiche aussi ce versement de février, avec détail, correction et annulation, même lorsque seul janvier est sélectionné.

Un salaire déjà payé ne peut pas être diminué sous le montant reçu. Corriger d’abord les versements concernés avec motif et confirmation. Les corrections erronées et concurrentes sont refusées sans changement partiel.

## Couverture automatique de la dette

Configurer explicitement la dette initiale (zéro autorisé) et la date de début du suivi. L’absence de configuration est signalée, sans inventer une dette nulle. Une date future est possible : le suivi reste alors « non commencé ».

À une date de clôture donnée, seules les opérations réalisées à partir du début du suivi et jusqu’à cette clôture entrent dans les cumuls de couverture :

```text
Référence = dette initiale + nouvelles dettes cumulées
Contribution = bénéfices nets cumulés + apports personnels cumulés
Situation signée = contribution − référence
Reste à couvrir = max(0, −situation signée)
Excédent = max(0, situation signée)
Couverture visuelle = contribution / référence × 100, bornée entre 0 et 100
```

Si la référence vaut zéro : couverture de 100 % en situation positive ou nulle, 0 % en situation négative ; aucune division par zéro. Les pertes ne sont jamais écrêtées : le reste peut dépasser la dette initiale. Le solde n’est jamais réinitialisé en janvier. Une perte après couverture consomme l’excédent puis peut faire réapparaître un reste à couvrir.

Exemple : dette initiale de 20 000 DT ; séances après charges +3 000, buvette +2 000, logement +5 000 et agriculture −5 000 donnent un net de 5 000 DT. Des apports de 1 000 et 2 000 DT portent la contribution à 8 000 DT : reste de 12 000 DT, excédent de 0 DT, couverture de 40 %. Une perte ultérieure de 2 000 DT porte le reste à 14 000 DT.

**Il s’agit d’un indicateur de couverture par les résultats et les apports. Il ne constitue ni la preuve d’un remboursement effectif aux créanciers ni un solde bancaire ou de caisse.** Cette phase ne crée aucune écriture fictive de remboursement.

## Périodes et historique

Le mois courant à Tunis est sélectionné par défaut. Les contrôles permettent le mois précédent/suivant, un mois précis, une année précise, l’année courante, tout l’historique ou des dates personnalisées. Un filtre historique montre la couverture à cette date et non celle d’aujourd’hui ; la couverture actuelle est affichée séparément. Les clôtures futures sont limitées à aujourd’hui pour les opérations réalisées.

Les bilans d’activité conservent les opérations antérieures au début du suivi. Seule leur participation à la couverture commence à la date configurée. Les cumuls par contributeur suivent cette date ; les cumuls du logement et de l’agriculture affichent tout leur historique jusqu’à la clôture.

Le tableau annuel présente les douze mois, les quatre résultats, les apports, les dettes nouvelles, les variations et les situations au début/à la fin. Les flux annuels sont additionnés ; les soldes mensuels de dette ne le sont pas. Avant le début du suivi, la situation est non commencée. Le premier mois peut ne couvrir qu’une partie du mois selon la date choisie.

Chaque saisie exige un montant strictement positif, une date effective non future et un motif. Les notes sont facultatives. Les dates de création ne servent pas à choisir la période financière. Deux pièces légitimes de même montant et de même date restent possibles ; l’idempotence se fonde sur une clé de commande distincte.

Une correction conserve l’original annulé et ajoute une écriture de remplacement. Une annulation conserve la pièce et retire ses effets. Les deux exigent motif et confirmation. Les corrections anciennes recalculent automatiquement les périodes ultérieures, sans solde résiduel stocké ou bouton de remise à zéro. Le journal privé conserve valeurs avant/après, auteur et date. Les contributeurs sont désactivables et ne sont pas supprimés avec leur historique.

Les encaissements et la buvette sont en lecture seule dans cette rubrique. Pour les corriger, ouvrir leur module d’origine. Aucun détail financier privé n’est ajouté aux anciennes réponses API, au tableau de bord commun ou à l’audit opérationnel.

## Architecture et migration

La migration `20261216001000_private_finance` crée huit modèles : `PrivateFinanceGrant`, `FinanceContributor`, `FinanceEntry`, `FinanceSalaryRule`, `FinanceSalaryOverride`, `FinanceDebtConfiguration`, `FinanceCommand`, `FinanceAudit`, et deux enums. Toutes les relations pointant vers les comptes existants sont restrictives. Les montants utilisent `Decimal(14,3)`, les dates effectives PostgreSQL `DATE` et les horodatages `TIMESTAMPTZ`.

Le SQL est transactionnel et additif : nouvelles tables, index, clés étrangères, contraintes et triggers sur ces seules tables. Aucune table existante, migration antérieure, ligne métier, donnée de connexion ou configuration n’est réécrite. Les originaux, commandes, audits et versions de dette sont protégés en base contre les modifications/suppressions. Les changements de contributeur, de salaire et d’autorisation exigent un audit préalable dans la même commande.

Les mutations privées utilisent le verrou 736206, distinct des verrous existants. La clé d’idempotence est associée au contenu et à l’auteur. Un contrôle de version empêche d’écraser une configuration périmée. L’unicité du mois empêche les doublons de règles/exceptions. La lecture globale utilise un seul instantané RepeatableRead ; un index de cumuls journaliers partage les mêmes formules entre les vues, périodes et graphiques, sans cache interutilisateurs.

Voir le compte rendu [VERIFICATION-FINANCE-PRIVEE.md](VERIFICATION-FINANCE-PRIVEE.md) pour les validations exécutées et celles restant à effectuer avant production.
