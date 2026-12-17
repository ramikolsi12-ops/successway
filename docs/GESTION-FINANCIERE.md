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

**Initialiser la dette restante actuelle** en saisissant ce qui reste réellement à couvrir maintenant (zéro autorisé). Le serveur enregistre l’instant exact, avec millisecondes, et un instantané des familles d’opérations déjà présentes. Saisir 20 000 DT affiche immédiatement un reste de 20 000 DT et une contribution nulle, même si les historiques contiennent d’anciens bénéfices, pertes et apports. La date et l’heure ne sont pas choisies par le navigateur ; elles s’affichent en heure de Tunis. L’absence de configuration est signalée, sans inventer une dette nulle.

Une dette enregistrée dans l’ancienne version reste **conservée avec son calcul par date et sans heure inventée**. Pour adopter le nouveau fonctionnement, le propriétaire doit confirmer **Redéfinir la dette restante actuelle** avec le montant réel restant. Le déploiement ne fait pas cette opération.

Trois actions distinctes sont disponibles :

- **Corriger le montant de référence** : corrige une erreur de montant, conserve l’instant et toutes les variations de la référence ; motif obligatoire, ancienne valeur conservée.
- **Redéfinir la dette restante actuelle** : crée une nouvelle référence à l’instant serveur, avec contribution nulle ; montant, motif et confirmation explicites ; anciennes références et opérations conservées.
- **Ajouter une nouvelle dette** : augmente le montant à couvrir, sans changer la référence. Ne pas ressaisir une dépense déjà déduite des résultats.

À une date de clôture donnée, seules les variations valides rattachées à la référence active entrent dans ses cumuls :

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

**Vue d’ensemble** est toujours globale jusqu’à aujourd’hui, toutes années confondues. Elle ne propose aucun filtre temporel. Elle présente d’abord la dette actuelle, puis les résultats participant à sa référence, le récapitulatif historique complet et les apports par contributeur depuis la référence. Les graphiques montrent automatiquement les douze derniers mois sans filtrer les indicateurs. **Actualiser** et le journal privé restent disponibles. Un chargement est effectué à l’ouverture/au retour et au retour de visibilité, sans boucle de rechargement ni actualisation de la page entière.

Les autres modules privés conservent tous leurs filtres : mois précédent/suivant, mois précis, année, périodes rapides et dates personnalisées. Le mois courant à Tunis reste sélectionné par défaut. Dans **Dette globale**, le montant actuel reste cumulatif et indépendant de ces filtres ; les situations historiques et les références antérieures sont affichées séparément. Les clôtures futures sont limitées à aujourd’hui pour les opérations réalisées.

Les bilans d’activité et les cumuls historiques par contributeur conservent toutes les opérations jusqu’à la clôture, y compris celles antérieures à la référence. Le récapitulatif des apports **depuis la référence** est distinct dans la vue d’ensemble. Les noms des contributeurs proviennent des données saisies.

Le tableau annuel présente les douze mois, les quatre résultats, les apports, les dettes nouvelles, les variations et les situations au début/à la fin. Les flux annuels sont additionnés ; les soldes mensuels de dette ne le sont pas. Avant le début du suivi, la situation est non commencée. Le premier mois peut ne couvrir qu’une partie du mois selon la date choisie.

Chaque saisie exige un montant strictement positif, une date effective non future et un motif. Les notes sont facultatives. Les dates de création ne servent pas à choisir la période financière. Deux pièces légitimes de même montant et de même date restent possibles ; l’idempotence se fonde sur une clé de commande distincte.

Une correction conserve l’original annulé et ajoute un remplacement. La couverture suit **la famille complète de l’original**, pour les écritures privées, encaissements et opérations de buvette. Corriger 1 000 DT en 800 DT sur une opération participante remplace son effet par 800 DT, sans ajouter une seconde recette. Annuler la famille retire son effet. Une famille comprise dans l’instantané de référence reste exclue même lorsqu’elle est corrigée après celui-ci. Les résultats historiques, eux, reflètent toujours les corrections valides.

La règle couvre aussi les réévaluations FIFO indirectes : si la correction d’un ancien stock change le coût d’une vente déjà comptabilisée depuis la référence, seul ce delta historique est neutralisé dans sa couverture. Les nouvelles ventes utilisent le coût canonique courant. Les corrections et annulations de la vente participante restent prises en compte, sans réimporter ce delta historique. Le tableau de participation indique la valorisation historique neutralisée ; le module Buvette conserve entièrement ses résultats et sa caisse réels. Une révision sans origine traçable exige un rapprochement, sans bilan nul inventé.

Une nouvelle saisie dont la date effective précède la référence est exclue de la couverture par défaut et apparaît **À confirmer**. Dans **Dette globale → Participation des opérations**, le propriétaire précise avec motif s’il s’agit d’un historique déjà compris dans la dette ou d’une nouvelle variation réelle. Une inclusion d’antidaté prend effet à la date de la confirmation ; elle ne réécrit pas la couverture antérieure. Les dates des paiements et écritures privées restent précises au jour : une saisie nouvelle du même jour est traitée comme un nouveau mouvement ; si elle reprend un ancien papier, le propriétaire peut explicitement la qualifier comme historique. La buvette conserve son horodatage effectif exact. La décision est historisée et suit les remplacements de l’original. Deux décisions concurrentes ou périmées sont refusées.

Un remboursement réel de 300 DT concernant un ancien revenu doit être saisi comme une **nouvelle dépense à sa date réelle**, avec une note liant l’ancien document. Il ne faut pas transformer une correction du revenu historique en faux mouvement de trésorerie. Les corrections et annulations exigent toujours motif et confirmation ; les contributeurs sont désactivables sans suppression de leurs apports. Aucun solde restant n’est stocké pour être modifié directement.

Les encaissements et la buvette sont en lecture seule dans cette rubrique. Pour les corriger, ouvrir leur module d’origine. Aucun détail financier privé n’est ajouté aux anciennes réponses API, au tableau de bord commun ou à l’audit opérationnel.

## Architecture et migration

La migration `20261216001000_private_finance` crée huit modèles : `PrivateFinanceGrant`, `FinanceContributor`, `FinanceEntry`, `FinanceSalaryRule`, `FinanceSalaryOverride`, `FinanceDebtConfiguration`, `FinanceCommand`, `FinanceAudit`, et deux enums. Toutes les relations pointant vers les comptes existants sont restrictives. Les montants utilisent `Decimal(14,3)`, les dates effectives PostgreSQL `DATE` et les horodatages `TIMESTAMPTZ`.

Le SQL est transactionnel et additif : nouvelles tables, index, clés étrangères, contraintes et triggers sur ces seules tables. Aucune table existante, migration antérieure, ligne métier, donnée de connexion ou configuration n’est réécrite. Les originaux, commandes, audits et versions de dette sont protégés en base contre les modifications/suppressions. Les changements de contributeur, de salaire et d’autorisation exigent un audit préalable dans la même commande.

La migration additive `20261217001000_debt_references` ajoute `FinanceDebtReference` (instantané, montant, instant exact, auteur, motif et note), `FinanceDebtCorrection` (versions du montant sans changement d’instant) et `FinanceDebtDecision` (qualifications explicites d’une famille d’opérations). Les trois tables sont immuables en base. Les anciennes configurations ne sont ni modifiées ni converties ; aucune valeur historique manquante n’est inventée.

Les mutations privées utilisent le verrou 736206. La capture d’une référence et les qualifications acquièrent les verrous existants dans l’ordre **736204 → 736205 → 736206**, puis lisent l’heure PostgreSQL et les sources à jour. Les écrivains du centre et de la buvette continuent d’utiliser leurs verrous actuels et leurs règles inchangées. Un mouvement simultané est ainsi capturé avant la référence ou apparaît parmi les nouvelles familles, sans double comptabilisation. La clé d’idempotence est associée au contenu et à l’auteur. Un contrôle de version empêche d’écraser une configuration/décision périmée. La lecture globale utilise un instantané RepeatableRead et les formules Decimal communes, sans cache interutilisateurs. Le déploiement conserve la topologie Docker et le fuseau PostgreSQL Africa/Tunis.

Voir le compte rendu [VERIFICATION-FINANCE-PRIVEE.md](VERIFICATION-FINANCE-PRIVEE.md) pour les validations exécutées et celles restant à effectuer avant production.
