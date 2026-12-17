# Gestion financière privée — compte rendu du 17/12/2026

## Résultat fonctionnel

Six vues privées sont ajoutées : vue d’ensemble, centre, logement, agriculture, apports et dette globale. Elles permettent les saisies manuelles, corrections/annulations tracées, contributeurs actifs/inactifs, salaire effectif par mois avec exceptions et paiements partiels, dette initiale versionnée, nouvelles dettes, filtres de période, graphiques et report de couverture mensuel/annuel.

Les encaissements réels des professeurs et le bénéfice de buvette sont lus depuis leurs sources existantes. Aucun chiffre, compte, mot de passe, salaire, contributeur ou dette de démonstration n’est installé. Le propriétaire doit recevoir explicitement la capacité privée via le CLI ; tous les droits opérationnels antérieurs de la secrétaire sont conservés. Aucun nouveau secret ou paquet n’est requis.

## Fichiers créés

| Fichier | Rôle |
| --- | --- |
| `prisma/migrations/20261216001000_private_finance/migration.sql` | Migration additive transactionnelle |
| `src/types/private-finance.ts` | Types de données sérialisées et sections |
| `src/validations/private-finance.ts` | Validation serveur stricte |
| `src/lib/private-finance.ts` | Decimal, cumuls, couverture et salaire mensuel |
| `src/server/private-finance-access.ts` | Contrôle des pages, API et services |
| `src/services/private-finance.ts` | Écritures, idempotence, verrous et audit privé |
| `src/services/private-finance-read.ts` | Lecture cohérente centralisée des sources |
| `src/app/api/gestion-financiere/route.ts` | Lecture du bilan |
| `src/app/api/gestion-financiere/[resource]/route.ts` | Création des écritures/configurations |
| `src/app/api/gestion-financiere/[resource]/[id]/route.ts` | Corrections et annulations |
| `src/app/(admin)/gestion-financiere/[[...section]]/page.tsx` | Six pages privées dynamiques |
| `src/app/(admin)/gestion-financiere/loading.tsx` | Chargement |
| `src/app/(admin)/gestion-financiere/error.tsx` | Erreur sans chiffres trompeurs |
| `src/features/private-finance/finance-view.tsx` | Vues, filtres, tableaux, graphiques et historique |
| `src/features/private-finance/forms.tsx` | Saisie, confirmations, motifs et protection des doubles clics |
| `src/features/private-finance/finance.css` | Styles propres à ces pages |
| `scripts/docker/private-finance-access.ts` | Attribution/révocation explicite du propriétaire |
| `scripts/docker/finance-integrity.mjs` | Inventaire en lecture seule et empreintes des données |
| `scripts/docker/compare-finance-integrity.mjs` | Comparaison avant/après, échec en cas d’écart |
| `tests/unit/private-finance.test.ts` | Formules et validations |
| `tests/unit/private-finance-api.test.ts` | Confidentialité et gardes API/pages |
| `tests/integration/private-finance.test.ts` | PostgreSQL, sources, concurrence et historique |
| `docs/GESTION-FINANCIERE.md` | Guide d’utilisation et règles |
| `docs/VERIFICATION-FINANCE-PRIVEE.md` | Présent compte rendu |

## Fichiers modifiés

| Fichier | Modification |
| --- | --- |
| `prisma/schema.prisma` | Huit modèles, deux enums et relations inverses sur les comptes ; aucun nouveau champ utilisateur stocké |
| `src/app/(admin)/layout.tsx` | Lecture de la capacité pour le menu conditionnel |
| `src/components/app-shell.tsx` | Menu privé conditionnel et six sous-rubriques |
| `src/lib/navigation.ts` | Déclaration de la rubrique, filtrée dans la coque |
| `src/services/buvette-read.ts` | Export du calcul existant sans changement de formule, partagé par le nouveau bilan |
| `Dockerfile` | Ajout des trois outils d’exploitation à l’image tools uniquement |
| `tests/helpers/test-database.ts` | Inclusion des tables privées dans le nettoyage de la seule base jetable autorisée |
| `.gitignore` | Exclusion des archives PostgreSQL et sauvegardes compressées |
| `README.md` | Douzième migration, guide privé et distinction des accès |
| `DEPLOYMENT.md` | Sauvegarde, copie indépendante, restauration isolée, comparaison, migration, attribution du propriétaire et retour arrière |
| `docs/ARCHITECTURE.md` | Documentation du registre privé et du moteur de calcul |

Les anciens fichiers de migration, secrets, paramètres d’authentification, mots de passe, services Compose, pages métier existantes, calculs de paiement et registre de stock/caisse n’ont pas été réécrits. Le seul changement visuel commun est l’apparition conditionnelle du nouveau menu.

## Modèles et SQL

Modèles ajoutés : `PrivateFinanceGrant`, `FinanceContributor`, `FinanceEntry`, `FinanceSalaryRule`, `FinanceSalaryOverride`, `FinanceDebtConfiguration`, `FinanceCommand`, `FinanceAudit`. Enums : `FinanceActivity`, `FinanceEntryKind`.

La migration crée uniquement les tables, enums, index, relations restrictives, contraintes de montants/mois/nature et triggers propres à ces tables. Un index partiel n’autorise qu’un propriétaire actif. Les historiques de commandes, audits et configurations de dette sont append-only ; les écritures financières ne changent que pour leur annulation, sous audit préalable. Les versions de salaire et de contributeur sont protégées par audit et contrôle de version côté service.

Le SQL a été inspecté et appliqué sur les environnements isolés. Il ne contient aucune suppression, vidage, réécriture ou altération des tables métier existantes. Les onze migrations historiques ont conservé leur contenu et leurs checksums.

## Calculs et absence de double comptabilisation

Le résultat global est la somme de quatre lignes : encaissements du centre après dépenses/salaires payés, bénéfice net de buvette, résultat logement et résultat agriculture. Le sous-total centre avec buvette n’est pas ajouté à nouveau. La caisse et les transferts ne deviennent pas des bénéfices. Les charges de buvette ne sont pas importées comme dépenses du centre.

Depuis le début configuré du suivi : référence = dette initiale + nouvelles dettes ; contribution = bénéfices nets + apports ; situation signée = contribution − référence ; reste = max(0, −situation) ; excédent = max(0, situation). Le pourcentage visuel est borné entre 0 et 100, avec traitement explicite d’une référence nulle. Les pertes restent signées et peuvent réintroduire une dette après un excédent. Les apports et nouvelles dettes n’augmentent jamais les revenus des activités. Aucun remboursement fictif n’est créé.

Les salaires prévus ne sont pas des sorties d’argent. Les paiements suivent leur date réelle et ne peuvent dépasser le salaire applicable au mois auquel ils sont affectés. Les modifications salariales sont refusées si elles rendent incohérents des paiements existants. Les corrections de sources anciennes se répercutent à la lecture sur tous les mois suivants, sans reset mensuel ou annuel.

Les lectures partagent un instantané RepeatableRead et les formules du moteur central. Les doubles clics sont protégés par clé d’idempotence liée au contenu et à l’auteur ; les écritures privées sont sérialisées avec un verrou distinct de ceux des paiements/buvette. Plusieurs pièces légitimes de même date/montant restent possibles.

## Vérifications réellement exécutées

| Contrôle | Résultat |
| --- | --- |
| TypeScript / génération des types Next | Réussi |
| ESLint du projet | Réussi |
| Prisma validate / génération du client | Réussi |
| Suite unitaire complète | **369 tests, 39 fichiers, réussis** |
| Suite d’intégration PostgreSQL complète | **163 tests, 15 fichiers, réussis** |
| Derniers contrôles des services privés | **20 tests d’intégration**, dont la révocation d’un propriétaire devenu inactif |
| Régression des modules préexistants | Les 455 tests antérieurs font partie des suites réussies |
| Build Next de production dans Docker Linux | Réussi |
| Images runner et tools | Construites avec succès, UID/GID 1001, vérifications de packaging passées |
| Restauration réelle d’une archive sur un nouveau volume | Réussie, avant migration |
| Migration de la copie restaurée, 11→12 | Réussie |
| Comparaison des 24 tables existantes avant/après | Tous les compteurs et empreintes complètes de valeurs/relations identiques |
| Comparaison des agrégats existants | Charges, encaissements, affectations, caisse buvette, quantité/coût du stock et bénéfice buvette identiques |
| Refus d’une comparaison incohérente | Le comparateur renvoie un échec devant un rapport volontairement modifié, sans accéder à une base |
| Comptes dans l’image compilée | Connexion d’un administrateur déjà présent dans l’archive et d’un second compte secrétaire de test réussie |
| Sections opérationnelles HTTP | Les 7 sections préexistantes accessibles aux deux comptes |
| Pages et API privées | Les 6 vues accessibles au propriétaire ; aucune donnée privée servie à la secrétaire ; API 403 pour elle et 401 sans session |
| Falsification de rôle et origine étrangère | Refusées par les API privées |
| Redémarrage/recréation application et PostgreSQL | Données de la copie conservées ; bilan privé et solde de buvette vérifiés |
| Journaux de l’application isolée | Aucun mot de passe de test, détail de contributeur privé ou avertissement pg/Modal recherché trouvé |
| Image finale après ajustements | Vérification HTTP/SSR renouvelée : vues privées et communes, droits, salaire payé hors période, données conservées, exécution non-root et absence de secrets d’image |
| Diff Git / fichiers ignorés | Archives et configurations privées exclues ; anciennes migrations inchangées |

Les suites couvrent notamment les scénarios de sécurité 1–9, centre/salaires 10–22, logement/agriculture 23–29, apports 30–37, dette 38–57, périodes 58–67 et intégrité 68–81 de la demande. Les cas de dette de 20 000 DT, net de 5 000 DT, apports de 3 000 DT, reste de 12 000 DT avec 40 % de couverture, perte suivante, nouvel apport, nouvelle dette, excédent puis perte supérieure, début de suivi, configuration absente/zéro et précision au millime sont testés. La restauration et les comparaisons complètent les tests de calcul et les régressions des anciennes fonctions.

Les suites complètes totalisent **532 tests réussis**. Le dernier ajustement de l’historique salarial a également été vérifié par les 20 tests d’intégration privés et dans l’image finale : un versement de février pour janvier est visible dans l’historique du salaire de janvier sans réduire le bénéfice de janvier.

La répétition utilise exclusivement des données fictives issues de l’ancien projet Docker de validation. Son archive a été réellement restaurée dans `successway_finance_validation`, sur un volume distinct du volume source et de celui du centre. Les rapports privés de répétition et l’archive sont conservés sous `.local/private-finance/`, exclu de Git. L’application de validation n’a été exposée que sur 127.0.0.1:3119. Les services de répétition ont été arrêtés en conservant leurs volumes.

Une première exécution d’intégration a échoué parce qu’une fixture utilisait `confirm` au lieu de `confirmed` pour une ancienne reprise d’impayé. La fixture a été corrigée, puis les suites ont réussi. Ce problème ne concernait pas une donnée existante ni le code de reprise.

## Limites et contrôles restant à effectuer

La base réelle locale et le VPS n’ont servi à aucun test, restauration ou migration de cette phase. Aucun SSH, push GitHub ou déploiement de production n’a été effectué. Une répétition sur des données fictives ne prouve pas à elle seule la restaurabilité de l’archive réelle du VPS. **Avant production, exécuter la sauvegarde, sa copie indépendante, la restauration et les comparaisons du guide de déploiement sur l’état réel à migrer.** Aucun pourcentage absolu d’absence de risque n’est promis.

La validation visuelle et tactile des nouvelles pages et formulaires, notamment sur téléphone, reste manuelle. Les vérifications HTTP/SSR ne constituent pas une validation visuelle. Aucun test Playwright, autre framework E2E navigateur ou navigateur automatisé n’a été créé ou exécuté.

L’audit npm réellement relancé signale deux paquets préexistants, de niveaux critique et faible, déjà décrits dans `VERIFICATION.md` (`cross-spawn` sur Windows et `minimatch`). L’audit `--omit=dev` signale encore `cross-spawn` via la chaîne de dépendances Prisma : il ne faut pas le présenter comme exempt d’avis critique. Aucun paquet ni lockfile n’a été changé pour cette phase et aucun correctif forcé n’a été appliqué. La maintenance de ces dépendances reste à examiner séparément. Le montage local de certificats publics approuvés a servi au téléchargement npm sans désactiver TLS ; il n’entre pas dans les images. Le runner exclut les outils de développement, contrairement à l’image tools réservée aux commandes d’exploitation.

Le [déploiement manuel](../DEPLOYMENT.md#gestion-financière-privée--migration-et-déploiement-manuel) conserve les secrets et le volume actuels, construit avant la maintenance, fige les écritures, sauvegarde, vérifie une restauration isolée puis la migration, compare la production avant/après, accorde le propriétaire et redémarre. Le retour arrière utilise l’image applicative conservée avec les nouvelles tables intactes. Toute restauration sur la production nécessite une décision explicite, une sauvegarde de son état actuel et une procédure séparée.
