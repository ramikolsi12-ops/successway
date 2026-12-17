# Correction de la vue globale et de la dette restante — 17 décembre 2026

## Résultat

La vue d’ensemble privée affiche la situation globale actuelle, toutes années confondues, sans filtre temporel. Les filtres sont conservés dans les cinq autres vues privées et dans la buvette. La dette actuelle est indépendante des périodes historiques sélectionnées ailleurs.

Une initialisation explicite de 20 000 DT représente exactement **20 000 DT restant à couvrir à l’instant de la saisie**. Les anciennes recettes, dépenses, pertes et contributions restent dans les historiques sans couvrir une seconde fois ce montant. Les mouvements valides suivants le font évoluer automatiquement. Les configurations anciennes sont conservées avec leur signification par date ; aucune heure historique n’est inventée et le déploiement ne les convertit pas.

## Analyse et périmètre

Architecture, schéma Prisma, douze migrations existantes, services de lecture/écriture privés, paiements, corrections, buvette et révisions FIFO, validations, autorisations, formulaires, cache, Docker, PostgreSQL et documentation de déploiement ont été examinés. Les guides Next.js installés ont été consultés pour les pages, Route Handlers, données privées et actualisation.

Les formules de salaire, séances, encaissements, affectations, stock et caisse sont réutilisées. Aucun changement aux comptes, cookies, secrets, droits opérationnels de la secrétaire, dépendances ou fichiers Docker Compose. Les nouvelles sources privées lisent les données originales et ne dupliquent aucun encaissement ni mouvement de caisse.

## Fonctionnement

La vue globale présente, dans cet ordre :

1. Dette restante actuelle mise en évidence, montant renseigné, instant exact de référence à Tunis, nouvelles dettes, bénéfice, apports, contribution, progression et excédent.
2. Actions distinctes d’initialisation, de correction du montant et de redéfinition.
3. Résultats des quatre activités depuis la référence, avec sous-total centre et buvette informatif.
4. Résultats historiques globaux des activités et apports.
5. Apports depuis la référence par contributeur, sans noms codés en dur.
6. Qualifications en attente et valorisations historiques neutralisées, lorsqu’elles existent.
7. Graphiques automatiques sur les douze derniers mois. Le choix d’un indicateur ne filtre aucune donnée globale.

« Actualiser » et le journal privé restent disponibles. Les mutations rechargent les données ; l’ouverture, le retour et le retour de visibilité déclenchent également une lecture sans cache. Les événements de visibilité sont regroupés, sans polling ni rechargement de toute la page. Un échec masque les indicateurs au lieu de les remplacer par des zéros.

## Référence, corrections et antidatés

Le serveur acquiert les verrous existants **736204 → 736205 → 736206**, puis lit l’heure PostgreSQL et les sources après la fin des écrivains éventuellement attendus. Il conserve montant, auteur, motif, note facultative et instantané : instant UTC à la milliseconde, familles exclues, empreinte des sources, compteurs, situation historique et repères des révisions de stock.

La distinction repose sur les **familles d’originaux et de remplacements**, et non sur la seule date de création d’une nouvelle ligne ni sur la soustraction de deux totaux globaux. Une opération comprise dans l’instantané reste exclue malgré ses corrections ultérieures. Les familles postérieures utilisent leur version valide courante : corriger 1 000 en 800 remplace l’effet, annuler le retire. La période de participation suit le mouvement original, sans déplacer artificiellement une correction vers sa date de saisie.

Les révisions FIFO sont examinées avec leur opération causale. Un ancien stock corrigé peut changer le bénéfice historique de ventes récentes ; seul le delta causé par cette correction historique est neutralisé pour leur couverture. Il est conservé à travers les remplacements de la vente. Les futures ventes utilisent le coût canonique courant. Les règles et la caisse du module Buvette restent inchangées. Le rapprochement est visible dans le tableau de participation. Une cause absente ou introuvable bloque le calcul concerné avec une erreur de rapprochement, sans valeur inventée.

Un nouvel antidaté est exclu par défaut. Le propriétaire confirme avec motif s’il s’agit d’un historique déjà compris dans la dette ou d’une nouvelle variation réelle. Une inclusion d’antidaté prend effet au jour de cette confirmation, sans modifier les historiques du module source. Les choix sont persistants, versionnés, idempotents et audités ; une qualification périmée est refusée. Les remboursements réellement effectués après la référence se saisissent comme nouvelles dépenses à leur date réelle, avec lien descriptif vers l’ancien document.

Les encaissements et écritures privées ont une date effective au jour, sans heure rétroactive connue. Leurs nouvelles saisies du même jour sont traitées comme de nouveaux mouvements ; une reprise papier du même jour peut être explicitement qualifiée comme historique. Les opérations déjà présentes lors de l’initialisation sont exclues même si elles portent la même date. La buvette conserve l’heure effective de chaque opération.

**Corriger le montant de référence** ajoute une révision de montant, conserve l’instant et les variations et exige un motif. **Redéfinir la dette restante actuelle** exige montant, motif, confirmation explicite, et crée une nouvelle référence avec contribution nulle. **Ajouter une nouvelle dette** ne déplace pas la référence. Aucun historique n’est supprimé.

## Formules et précision

```text
Centre hors buvette = encaissements valides − salaires réellement payés − charges du centre
Logement / agriculture = revenus reçus − dépenses payées
Net global = centre hors buvette + bénéfice net buvette + logement + agriculture
Contribution = net global participant + apports participants
Montant à couvrir = montant de référence + nouvelles dettes participantes
Situation signée = contribution − montant à couvrir
Reste = max(0, −situation signée)
Excédent = max(0, situation signée)
Progression affichée = bornée entre 0 et 100 %
```

Les apports ne deviennent pas des bénéfices commerciaux et la buvette est comptée une seule fois. Les pertes restent signées et peuvent augmenter le reste au-delà du montant initial. Une dépense agricole de 5 000 DT augmente automatiquement le reste de 5 000 DT sans création d’une dette supplémentaire. Après couverture, les gains deviennent un excédent ; une perte peut faire réapparaître un reste. Aucune remise à zéro mensuelle ou annuelle. Une référence nulle évite la division par zéro : progression de 100 % si la situation est positive ou nulle, sinon 0 %.

Calculs côté serveur en Decimal à trois décimales ; les conversions Number sont réservées aux dimensions des graphiques et au pourcentage visuel. Aucun reste directement modifiable n’est stocké. Chaque lecture privée utilise un instantané RepeatableRead et les mêmes formules pour les indicateurs et les clôtures. Les opérations futures sont exclues des résultats actuels.

## Schéma et SQL inspecté

Migration nécessaire : `20261217001000_debt_references/migration.sql`. Les anciens modèles ne permettent pas de représenter l’instant exact, un instantané de familles exclues ni les décisions de participation et corrections sans déplacer la référence.

| Nouvelle table | Objet |
| --- | --- |
| `FinanceDebtReference` | Montant réel de départ, instant exact, instantané JSON, auteur, motif, note |
| `FinanceDebtCorrection` | Corrections du montant, rattachées à une référence ou ancienne configuration |
| `FinanceDebtDecision` | Qualifications explicites et historisées d’une famille pour une référence |

Le SQL ajoute seulement trois tables, séquences/index, clés étrangères restrictives vers les tables nécessaires, contraintes de montant/motif/structure et triggers d’immutabilité. Il est encadré par `BEGIN` et `COMMIT` et réutilise la fonction de protection existante. Aucune suppression, modification de colonne, mise à jour de donnée ou conversion historique. Les douze migrations antérieures ne sont pas modifiées. Les seuls ajouts aux anciens modèles Prisma sont des relations inverses, sans nouvelle colonne utilisateur.

## Conservation et sécurité

Accès toujours contrôlé sur chaque page, API et transaction de service par `PrivateFinanceGrant`, avec un seul propriétaire actif possible. Aucun rôle fourni par le client n’est accepté. La secrétaire conserve les fonctionnalités opérationnelles et ne reçoit aucune donnée financière privée. Réponses privées sans cache partagé, contrôles d’origine pour les mutations et erreurs de production génériques. La santé HTTP exige désormais la migration des références et les tables privées nécessaires.

Le comparateur contrôle toutes les tables déjà présentes : 24 opérationnelles, plus les 8 privées et les 3 références lorsqu’elles existent. Un ancien rapport de 24 tables est refusé si sa liste de migrations atteste que la phase privée était déjà installée. Les comptes, audits, salaires, apports, configurations et relations sont comparés intégralement par empreintes, sans ignorer les métadonnées d’authentification.

## Vérifications réellement exécutées

- **600 tests passent : 417 unitaires dans 41 fichiers et 183 d’intégration dans 15 fichiers.** Les derniers tests couvrent notamment les valorisations FIFO historiques, les copies/pertes/dépenses, les décisions périmées, les montants attendus et le refus d’inventaires incomplets.
- **TypeScript, ESLint et Prisma Validate : succès.** Les douze migrations antérieures, Dockerfile, Compose et fichiers de dépendances sont inchangés ; `git diff --check` passe.
- Tests d’intégration uniquement sur des données fictives et `centre_formation_test:5435`, dont le nom et l’adresse sont contrôlés avant préparation.
- Migration sur une vraie restauration fictive PostgreSQL : **12 → 13**, 32 tables existantes identiques avant/après, sept agrégats identiques, checksums antérieurs conservés, trois tables nouvelles vides. Archive, état source et rapports conservés localement sous `.local/debt-reference/` et ignorés par Git.
- Images Linux de production `runner` et `tools` construites ; UID/GID non-root conservés, Prisma/runtime et absence d’outils de développement vérifiés lors du packaging.
- HTTP sans navigateur sur l’image finale : accès propriétaire/secrétaire, refus visiteur/intersite, six vues privées, absence des filtres globaux, conservation des cinq autres filtres, sept anciennes sections pour les deux comptes, antidaté exclu puis explicitement inclus, refus d’un montant attendu périmé, idempotence, dette et décisions conservées après recréation des conteneurs avec le même volume.
- Première installation dans une autre base fictive neuve, avec l’outil sécurisé d’initialisation : absence de dette inventée, anciennes recettes/pertes/apports du même jour conservés, initialisation exacte à **20 000 DT**, puis nouvelles opérations du même jour **+1 000 −200 → 19 200 DT**, et répétition idempotente de l’initialisation.
- Les deux comparaisons de 32 tables ont été exécutées avec l’image d’outils finale. Les quatre blocs Bash de la procédure financière de déploiement passent `bash -n`, sans exécution de ces commandes sur le VPS.

Aucun test Playwright ni framework E2E navigateur. Aucune connexion, écriture, migration, restauration ou exécution de test sur la production ou sur la base métier locale. Aucun push Git ni changement de secret. Les seuls resets de fixtures concernent la base jetable explicitement vérifiée.

## Fichiers créés

| Fichier | Rôle |
| --- | --- |
| `prisma/migrations/20261217001000_debt_references/migration.sql` | Migration additive |
| `src/lib/finance-debt-reference.ts` | Classification des familles et révisions applicables |
| `src/services/private-finance-sources.ts` | Sources canoniques, chaînes de corrections et causes FIFO |
| `src/services/private-finance-debt.ts` | Instant serveur, instantanés, références et couverture historique |
| `tests/unit/finance-debt-reference.test.ts` | Calculs, anciennes/nouvelles opérations et cas limites |
| `tests/unit/finance-integrity.test.ts` | Conservation des tables privées et refus d’écarts/inventaires incomplets |
| `docs/CORRECTION-DETTE-REFERENCE.md` | Présent compte rendu |

## Fichiers modifiés

| Fichier | Modification |
| --- | --- |
| `prisma/schema.prisma` | Trois modèles et relations inverses additives |
| `src/types/private-finance.ts` | Contrats de références, participations et modes de lecture |
| `src/validations/private-finance.ts` | Actions explicites, décisions strictes et mode global |
| `src/services/private-finance.ts` | Initialisation, correction, redéfinition, décisions et verrouillage |
| `src/services/private-finance-read.ts` | Vue globale, cumuls historiques et référence active séparés |
| `src/app/(admin)/gestion-financiere/[[...section]]/page.tsx` | Mode global exclusivement pour la vue d’ensemble |
| `src/app/api/gestion-financiere/[resource]/route.ts` | Mutations de référence et décisions privées |
| `src/app/api/health/route.ts` | Contrôle de disponibilité de la nouvelle migration/tables |
| `src/features/private-finance/finance-view.tsx` | Sections globales, filtres conservés ailleurs, historique et actualisation |
| `src/features/private-finance/forms.tsx` | Actions distinctes, avertissements, motifs et confirmations |
| `src/features/private-finance/finance.css` | Mise en évidence du reste actuel |
| `scripts/docker/finance-integrity.mjs` | Empreintes étendues à toutes les tables privées présentes |
| `scripts/docker/compare-finance-integrity.mjs` | Comparaison complète et refus des anciens rapports incomplets |
| `tests/helpers/test-database.ts` | Préparation des trois nouvelles tables dans la base jetable uniquement |
| `tests/integration/private-finance.test.ts` | Sources réelles, concurrence, héritage et non-régression |
| `tests/unit/private-finance.test.ts` | Validation du nouveau contrat, formules historiques conservées |
| `tests/unit/private-finance-api.test.ts` | Garde des nouvelles décisions pour la secrétaire |
| `tests/unit/health.test.ts` | Migration et tables de références requises |
| `DEPLOYMENT.md` | Nouvelle sauvegarde figée, répétition, empreintes, contrôles et retour arrière |
| `docs/GESTION-FINANCIERE.md` | Nouveau fonctionnement et usage administrateur |
| `docs/ARCHITECTURE.md` | Références, causes de révisions et conservation |
| `README.md` | Treizième migration et lien vers la procédure adaptée |

Les scripts et preuves `.local/debt-reference/` sont des artefacts de validation fictifs, ignorés par Git, et ne sont pas une procédure de migration de production.

## Production, sauvegarde et retour arrière

Suivre les commandes Bash et PowerShell exactes de [DEPLOYMENT.md — Gestion financière privée](../DEPLOYMENT.md#gestion-financière-privée--migration-et-déploiement-manuel), après revue et autorisation du déploiement :

1. Conserver l’image réellement en cours, récupérer le commit autorisé et construire `app` et `migrate`.
2. Vérifier le projet `successway`, `/opt/successway`, la base et le volume `successway_postgres_data` ; garder les mêmes secrets et le mode HTTP existant.
3. Arrêter les écrivains, sauvegarder avec `pg_dump -Fc`, contrôler la lisibilité et télécharger une copie indépendante sur le PC.
4. Restaurer réellement cette archive fraîche dans un nouveau projet/volume sans port PostgreSQL publié, comparer toutes les tables et migrer uniquement cette copie.
5. Vérifier le hash lu sur le PC, le commit et les images identiques, et l’absence de nouvelles écritures depuis le gel.
6. Seulement après validation et autorisation : `prisma migrate deploy` en production, comparaison avant/après, puis recréation de l’application sans ses dépendances.
7. Vérifier la santé, les anciens modules et la confidentialité avec les deux comptes. La dette n’est pas redéfinie automatiquement.

Ne pas réutiliser l’attestation, le dump de répétition ou le script ponctuel de la version précédente. Tout écart impose un diagnostic, sans ignorer les comptes ou audits et sans forcer les migrations.

Retour arrière : garder les tables ajoutées et le même volume, relancer l’ancienne image conservée. Si de nouvelles références ont déjà été saisies, suspendre temporairement l’accès privé avec l’outil serveur avant une ancienne image qui les ignore. Les données restent conservées et les modules opérationnels restent accessibles. Une restauration de production n’est jamais automatique et nécessite une autorisation distincte.

## Limites et contrôles encore nécessaires

- La répétition locale utilise une archive fictive. La restauration de la sauvegarde **réelle et fraîche** du VPS, sa comparaison et l’autorisation du déploiement restent à effectuer par l’opérateur.
- Les anciennes configurations n’ont pas d’heure exacte exploitable. Leur sens est conservé jusqu’à une redéfinition explicite.
- Une date effective au jour ne permet pas de deviner l’heure d’un ancien papier saisi plus tard le même jour ; une qualification explicite est disponible.
- Le build signale les deux alertes de dépendances préexistantes (une critique et une faible). Les dépendances n’ont pas été changées dans cette correction ; leur remédiation reste séparée.
