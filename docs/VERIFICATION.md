# Vérification de la phase 5 — 25/11/2026

## Mise à jour : tableau de bord entièrement mensuel

Le graphique, son composant, ses styles et ses helpers sont supprimés. Le tableau de bord utilise un mois sélectionné (AAAA-MM dans l’URL), avec le mois courant à Tunis par défaut et des commandes précédent/suivant/actuel. Toutes les cartes et les deux tableaux suivent ce mois. Les séances sont classées par date/heure de début, avec les occurrences fixes calculées sur cette seule période.

Les encaissements correspondent aux paiements espèces valides datés du mois ; le reste à encaisser correspond aux charges des séances du mois moins toutes leurs affectations valides, y compris issues de reçus d’autres mois. Le formulaire de paiement conserve le solde complet et le FIFO global. Aucun historique ou paramètre de connexion à la base n’est modifié.

Contrôles réellement exécutés : **219 tests unitaires dans 26 fichiers et 110 tests PostgreSQL dans 10 fichiers réussis, soit 329 tests**. TypeScript, ESLint et compilation de production réussissent. Les sept scénarios PostgreSQL du tableau de bord couvrent tarifs historiques, charge nulle, paiements annulés, FIFO entre mois, distinction entre encaissement et affectation, limites locales de février bissextile et d’anciens mois avec heure d’été, occurrences fixes, statuts, mois vide et signalement des charges manquantes. Les 26 tests unitaires des helpers couvrent validation de période, changement d’année, mois bissextile et fuseau de Tunis.

Les tests aux limites du mois ont révélé que les dates construites directement en SQL différaient des dates normalisées par l’adaptateur Prisma sous une session PostgreSQL non UTC. Les filtres utilisent désormais des paramètres Date typés, avec le même codec que les écritures et recherches ORM. Les lectures de contrôle ont confirmé la concordance des identifiants sélectionnés ; aucun horaire stocké n’a été réécrit. Les tests de tri comparent les débuts des séances, sans imposer un ordre artificiel entre deux séances commençant à la même heure.

Vérification visuelle restante : mois courant par défaut, sélection d’un autre mois, retour au mois actuel, pagination des séances, absence de graphique et aperçu du paiement depuis un solde mensuel. Aucun navigateur automatisé ni test dans la base réelle du centre.

## Correctifs après livraison : graphique et rafraîchissement de développement

Les titres SVG des barres du graphique reçoivent une seule chaîne de texte, pour éviter l’avertissement React et l’erreur d’hydratation constatés dans le journal de développement. Le rendu React sans navigateur de ce titre a été vérifié.

La CSP utilise désormais des nonces uniquement en production. En développement, elle reste identique entre les requêtes, autorise les scripts de Fast Refresh et le WebSocket local ; les chemins internes /_next/ sont exclus du proxy. Les règles d’accès aux pages et API privées restent en place.

Contrôles exécutés pour ce correctif : TypeScript et ESLint ciblé réussis ; 15 tests de proxy, configuration et requêtes d’authentification réussis. Deux requêtes réelles à la connexion retournent 200 avec la même CSP de développement ; l’API de session retourne 200 avec du JSON valide. Le WebSocket de développement reste connecté pendant le contrôle de 15 secondes avec les messages de synchronisation attendus. La validation visuelle de l’arrêt des clignotements nécessite un rechargement du navigateur après remplacement des scripts déjà ouverts. Aucun navigateur automatisé ni accès en écriture aux données du centre.

Version : **0.5.0**. Tous les contrôles ci-dessous ont réellement été exécutés. Les résultats des phases antérieures restent archivés dans leurs rapports.

## Résultats

| Commande/contrôle | Résultat final |
| --- | --- |
| npm.cmd run typecheck | Réussi |
| npm.cmd run lint | Réussi, sans avertissement |
| npm.cmd run db:validate | Schéma valide |
| npm.cmd test | 197 tests réussis, 26 fichiers, 23,85 s |
| npm.cmd run test:integration | 106 tests réussis, 10 fichiers, 52,48 s |
| npm.cmd run build | Production compilée ; génération Prisma et contrôle TypeScript réussis |
| npm.cmd audit --json --cache .local/npm-cache | 0 vulnérabilité signalée, 711 dépendances analysées |
| prisma migrate status | Neuf migrations à jour |
| prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code | Aucun écart détecté |
| Inspection SQL en lecture seule du centre | Aucune incohérence financière ; empreintes des enregistrements identiques avant/après |
| npm.cmd run start -- --port 3105 puis requêtes HTTP Node | Démarrage de production local et contrôles de protection réussis ; serveur temporaire arrêté |

Total : **303 tests dans 36 fichiers**. Aucun Playwright, Cypress, Selenium ou test navigateur n’a été installé, écrit ou exécuté. Les requêtes de contrôle HTTP utilisent Node et aucun navigateur ; elles ne créent ni paiement, ni professeur, ni réservation.

## Couverture

- Les régressions précédentes de tarification, FIFO 15+5 et 200/210, historiques, corrections, annulations, concurrence, idempotence et rollback restent incluses.
- Les horaires contrôlent jours fermés, bornes, créneaux adjacents, créations/modifications fixes, déplacements refusés et conservation des anciens créneaux/prix/statuts. Les helpers couvrent les exceptions supprimant une semaine, les séries sans horizon et les anciens intervalles traversant minuit.
- Le lecteur financier ciblé de l’agenda partage les formateurs historiques, conserve les allocations extournées/audits publics et n’interroge aucune finance sans séance terminée affichée.
- Les agrégats du tableau de bord sont comparés avec financialLedger/getProfessorFinance, dont charges nulles et impayées. Les encaissements annulés sont exclus ; les dates de caisse, graphiques et totaux restent cohérents. Une incohérence de charge manquante est détectée dans une transaction volontairement annulée.
- Les tests de dates/occupation couvrent minuit de Tunis, changement d’année, mois bissextile, millimes, montants limites, salles inactives, annulations, absences et fin exclusive sans mutation de statut.
- Les paramètres sont persistés avec leurs métadonnées, les changements incompatibles sont refusés, et une réservation concurrente est relue après acquisition du verrou partagé. Le logo est décodé/normalisé, conservé entre lecteurs, remplacé et retiré ; les audits ne contiennent pas ses octets. Les entrées invalides et corps trop volumineux sont rejetés.
- La sécurité couvre accès anonyme, activité/version des sessions, origine des mutations, limites des flux JSON et d’authentification, erreurs non techniques, nonce/CSP, validation d’environnement, vérification du mot de passe courant, révocation et absence de secrets dans les audits.
- Le plafond de trente tentatives par minute reste effectif lorsque l’identifiant change, et la limite de deux dérivations scrypt libère sa capacité après réussite comme après erreur.

## Vérification HTTP de production

Le serveur compilé a été lancé uniquement sur 127.0.0.1:3105 puis arrêté. Résultats observés : connexion 200, page privée 307 vers /connexion, API privée 401, logo public 404 en l’absence de logo configuré, endpoint CSRF 200, cookies HttpOnly/SameSite=Lax, refus du callback sans jeton CSRF, corps d’authentification trop grand 413. Les 23 balises script de la page de connexion portaient le nonce de la CSP, différent à chaque réponse, sans unsafe-eval en production. X-Content-Type-Options, X-Frame-Options et no-store ont été vérifiés.

Ces requêtes n’établissent pas une vérification visuelle des composants ou du rendu adaptatif. Aucune connexion réussie avec un faux compte n’a été créée dans la base du centre.

## Données et migrations

Le centre contient, lors du contrôle de cette phase, quatre séances concrètes, une charge et deux paiements. Les empreintes SHA-256 des lignes de ProfessorRateAgreement, TeachingSession, SessionCharge, ProfessorPayment et PaymentAllocation sont identiques avant/après. Il n’existe aucune séance terminée sans charge, charge au prix/professeur incohérent, affectation entre professeurs, reçu non affecté, charge suraffectée ou solde professeur incohérent.

Aucune migration de phase 5 n’est nécessaire : AppSetting existant suffit. Aucune migration antérieure, aucun montant ou historique n’est réécrit. Les neuf migrations de la base du centre et de la base isolée sont appliquées ; Prisma ne détecte aucun écart. Aucun reset de la base du centre n’a été exécuté.

Les fixtures sont exclusivement dans centre_formation_test sur localhost:5435, avec garde de destination avant nettoyage. Les paramètres temporaires et le mot de passe de fixture sont restaurés, sans diminuer la version des sessions.

## Incidents de vérification résolus

Le bac à sable Windows empêchait tsx de lire le profil système pendant le seed de test (uv_os_get_passwd ENOMEM). Le passage autorisé hors bac à sable a réussi, avec la même garde de base isolée. Ce message n’a pas été traité comme une défaillance applicative.

Deux fixtures du nouveau tableau de bord omettaient rateOverrideReason, exigé par la contrainte historique d’une finalisation exceptionnelle. Elles ont été corrigées ; les trois tests ciblés puis le passage complet de 106 tests réussissent. Les protections de la base ont été conservées.

L’audit npm échouait initialement sur la chaîne de certificats locale. Il a été exécuté avec NODE_EXTRA_CA_CERTS pointant sur une copie ignorée des certificats racines publics approuvés par Windows. Aucune vérification TLS n’a été désactivée et aucun audit fix --force n’a été utilisé. Les paramètres système/npm globaux n’ont pas été modifiés. [Documentation Node sur les certificats supplémentaires](https://nodejs.org/api/cli.html#node_extra_ca_certsfile).

## Vérifications manuelles restantes

Le [guide administrateur](GUIDE_ADMIN.md) et le [README](../README.md) décrivent les opérations à vérifier : écrans 1920×1080 et 1366×768, tablette/mobile, navigation réduite, logo sur connexion/menu après redémarrage, horaires/jours et historique, défilements et sélection de créneau, confirmations d’annulation/remplacement, formulaires financiers, graphiques, changement de mot de passe et rejet d’une ancienne session. Ces essais visuels n’ont pas été déclarés réussis sans observation.

HTTPS/HSTS externe, sauvegarde/restauration complète, serveur Ubuntu, Docker de production, Apache, domaine et GitLab CI/CD restent à préparer/exécuter en phase 6 selon [la checklist](PHASE6_CHECKLIST.md). Aucun déploiement externe n’a eu lieu.

## Phase 6.2 — validation Docker locale du 27 novembre 2026

Cette section actualise la préparation Docker citée dans la phase précédente. Le VPS n’a pas été contacté. Les commandes Ubuntu et l’inventaire des variables sont dans [DEPLOYMENT.md](../DEPLOYMENT.md).

Fichiers créés ou adaptés pour cette étape :

| Ensemble | Fichiers |
| --- | --- |
| Images et services | `Dockerfile`, `.dockerignore`, `docker-compose.prod.yml`, `next.config.ts` |
| Configuration protégée | `.env.production.example`, `.gitignore`, `.gitattributes`, `scripts/docker/create-production-env.sh` |
| Opérations et disponibilité | `scripts/docker/init-admin.mjs`, `scripts/docker/init-admin.d.mts`, `scripts/docker/validate-production.mjs`, `src/app/api/health/route.ts`, `src/proxy.ts` |
| Erreurs de production | `src/server/auth-options.ts`, `src/server/db.ts` |
| Régressions | `tests/unit/docker-initialization.test.ts`, `tests/unit/health.test.ts`, `tests/unit/auth-options.test.ts`, `tests/unit/proxy-security.test.ts`, `tests/integration/production-operations.test.ts` |
| Documentation | `DEPLOYMENT.md`, `README.md`, `docs/PHASE6_CHECKLIST.md`, `docs/VERIFICATION.md` |

`next-env.d.ts` a aussi été régénéré automatiquement par `next typegen` pour référencer les types de production. Aucun schéma Prisma, migration historique, calcul métier ou composant d’interface n’a été modifié.

Résultats observés :

- **237 tests unitaires dans 29 fichiers et 112 tests d’intégration dans 11 fichiers réussis**, soit 349 tests. Lint, TypeScript et validation du schéma Prisma réussis. Les intégrations restent limitées par leur garde à la base jetable `centre_formation_test` sur `127.0.0.1:5435`.
- `npm audit --omit=dev` : aucune vulnérabilité signalée. Aucun paquet ni fichier de verrouillage modifié.
- Compose validé avec Docker Engine 24.0.5 et Compose 2.20.2. Les deux cibles Docker `runner` et `tools` ont réellement été construites pour Linux. L’image finale d’application fait environ **301 Mio**, utilise Node.js **24.22.3** et l’UID/GID `1001:1001` ; elle ne contient ni fichier `.env`, ni secret d’exécution dans sa configuration, ni CLI Prisma, tsx, TypeScript, ESLint, Vitest ou outils de développement Next.js. Les assertions de packaging chargent Prisma, son compilateur WASM, pg et Sharp.
- Le Compose de production a été résolu avec des secrets de test distincts sous le projet **`successway-validation-7f6cd244`**. Seul son port d’application a été remplacé par `127.0.0.1:3116` pour préserver le port local 3000. Son volume `successway-validation-7f6cd244_postgres_data` et ses réseaux sont distincts des ressources du centre. PostgreSQL ne publie aucun port ; il reste uniquement sur son réseau interne, tandis que l’application rejoint aussi son bridge de publication locale.
- Les **neuf migrations** ont été appliquées sur une base neuve par `prisma migrate deploy`, avec le fuseau de session `Africa/Tunis`. L’application a attendu leur réussite. Le compte de test a été créé depuis stdin, sans mot de passe dans les arguments, l’environnement Compose ou les journaux ; une seconde initialisation sans stdin n’a modifié aucun compte, salle, paramètre ou migration. Les six salles de référence ont été créées par le seed existant.
- Les dix contrôles du script HTTP Node ont réussi : santé publique 200, API anonyme 401, CSRF et connexion valide, cookies `Secure`/`HttpOnly`/`SameSite=Lax` et préfixes sécurisés, session administrateur, paramètres et professeurs accessibles après connexion, mutation d’une autre origine refusée avec 403, logo public et révocation d’un cookie copié après déconnexion. Les en-têtes simulent la future terminaison HTTPS ; ils ne valident ni un certificat ni un navigateur.
- Un PNG de fixture a été envoyé à l’API sur cette seule base isolée et normalisé en WebP par Sharp Linux. Le logo public, le HTML de connexion, sa CSP avec nonce et un fichier JavaScript statique ont été servis correctement sous le système de fichiers en lecture seule.
- La recréation des conteneurs PostgreSQL et application a conservé les empreintes des comptes, salles, paramètres/logo et lignes de migrations, ainsi que le marqueur de persistance isolé.
- Une commande de migration volontairement terminée avec le code 17 a empêché l’application de démarrer. La commande normale a ensuite été restaurée, les migrations relancées sans changement et l’application remise en état sain.
- Une seconde installation sur un volume neuf a validé le Compose final, avec un port local de fixture distinct : la sonde PostgreSQL TCP (`pg_isready -h 127.0.0.1`) a attendu la fin de l’initialisation, puis les migrations ont terminé avec le code 0 et l’application a répondu 200. La sonde TCP évite de confondre le serveur temporaire sur socket Unix avec le serveur final prêt pour les autres conteneurs.
- L’arrêt du seul PostgreSQL isolé a produit une santé HTTP 503 et une erreur de connexion administrateur générique. Après son redémarrage sans retrait du volume, l’application s’est reconnectée et sa santé est revenue à 200. Le client du premier essai a réutilisé un socket HTTP expiré ; le même contrôle avec de nouvelles connexions HTTP a réussi, puis les contrôles de connexion ont été repassés.
- Les secrets aléatoires PostgreSQL, NextAuth et administrateur de validation sont absents des journaux contrôlés. Les diagnostics Prisma détaillés sont désactivés en production. Une régression passant par les vrais handlers NextAuth confirme qu’une exception de base ne divulgue ni chaîne de connexion ni requête SQL dans l’URL d’erreur publique.
- Le générateur Bash de configuration a été exécuté dans un conteneur sans réseau : permissions `600`, secrets distincts de longueurs attendues, cohérence du mot de passe dans `DATABASE_URL`, origine HTTPS, absence de mot de passe administrateur et refus d’écraser un fichier ou un lien symbolique vérifiés.

Docker Desktop local, limité à 2 Gio, est devenu non réactif après le premier build. Son redémarrage a été autorisé explicitement par le propriétaire et n’a supprimé aucun volume. Le build final avec deux workers et les contrôles ci-dessus ont ensuite réussi. La base locale existante a été retrouvée saine sur son port habituel `127.0.0.1:5434` ; aucune commande de préparation, migration ou seed de production ne l’a ciblée.

Aucun test Playwright, navigateur automatisé ou déploiement distant n’a été lancé. Les piles de validation ont été arrêtées après leurs contrôles ; leurs seuls volumes isolés sont conservés. Les fichiers et secrets de fixture restent sous `.local/`, ignoré par Git et exclu du contexte Docker. L’accès public HTTPS, Apache, les certificats, les sauvegardes/restaurations et GitLab CI/CD restent hors de cette étape. Les changements doivent être publiés dans le dépôt avant de suivre le guide sur le VPS.

## Option HTTP par IP — validation du 28 novembre 2026

Le propriétaire a demandé l’accès HTTP avant la création d’un enregistrement DNS. `docker-compose.http.yml` ajoute explicitement le port public `80` à la publication locale existante. Le fichier de production seul reste limité à `127.0.0.1:3000` ; PostgreSQL ne publie aucun port dans les deux modes. L’origine HTTPS reste celle des exemples et du générateur de secrets.

L’autorisation distante HTTP exige une IP littérale dans `NEXTAUTH_URL` et exactement `ALLOW_INSECURE_HTTP=true`. Le serveur conserve le choix des noms et attributs de cookies adapté au protocole, la vérification de session en base, les jetons CSRF et le contrôle d’origine. Les identifiants et sessions restent interceptables sur ce transport sans chiffrement, comme expliqué dans [le guide de déploiement](../DEPLOYMENT.md).

Les cinq formulaires de paiements et d’agenda qui utilisaient directement `crypto.randomUUID()` utilisent désormais `src/lib/idempotency-key.ts`. Le helper préfère cette méthode native, puis produit un UUIDv4 avec `crypto.getRandomValues` lorsque le navigateur HTTP ne l’expose pas. Aucun recours à `Math.random` n’a été ajouté ; les clés restent attachées aux mêmes commandes et réutilisées lors des mêmes reprises. [MDN : getRandomValues en contexte non sécurisé](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues), [MDN : randomUUID et contexte sécurisé](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID).

Vérifications réalisées :

- **250 tests unitaires dans 30 fichiers réussis**, dont dix tests de génération des identifiants et les régressions du choix explicite HTTP, des origines refusées et des cookies du proxy. ESLint et TypeScript réussis.
- Nouvelle image Linux `successway-app:http-validation` construite avec succès, y compris les assertions Prisma/Sharp et d’absence des outils de développement.
- Fusion Compose 2.20 vérifiée : l’option HTTP ajoute `0.0.0.0:80` et garde `127.0.0.1:3000`, sans aucune publication PostgreSQL. Pour les essais locaux uniquement, les ports ont été remplacés par des publications loopback `3118` et `3116` afin de ne pas exposer cette machine.
- Dix contrôles HTTP ont réussi avec `NEXTAUTH_URL=http://203.0.113.10` et l’option explicite, puis les mêmes dix contrôles ont réussi sur la même image avec l’origine HTTPS et l’option désactivée. L’IP documentaire et l’origine HTTPS étaient simulées par les en-têtes ; aucune requête vers un VPS, aucun DNS et aucun certificat TLS n’ont été utilisés.
- Connexion et déconnexion, cookies HttpOnly/SameSite=Lax, attribut Secure et préfixes adaptés au protocole, refus d’une autre origine, refus de l’accès anonyme et révocation des cookies copiés vérifiés dans les deux modes. Le logo de fixture stocké en base a continué à être servi.
- Les empreintes des salles, paramètres et logo ainsi que les nombres de séances, charges, paiements et affectations sont restés identiques pendant ces essais. Seuls les audits et versions de session du compte isolé ont changé avec ses connexions et déconnexions. La pile de test a ensuite été arrêtée en conservant son volume.

Fichiers concernés : `docker-compose.http.yml`, `docker-compose.prod.yml`, `.env.production.example`, `src/server/environment.ts`, `src/lib/idempotency-key.ts`, les cinq formulaires clients concernés, `scripts/docker/validate-production.mjs`, les tests unitaires d’environnement/proxy/identifiants, `README.md`, `DEPLOYMENT.md` et ce rapport. Aucune migration, règle financière, interface visuelle, configuration Apache ou ressource du VPS n’a été modifiée.

## Reprise des anciens impayés — validation du 28 novembre 2026

La fiche financière du professeur permet désormais de saisir un ancien solde impayé, avec montant, date de reprise, motif et confirmation. Cette dette est unique par professeur, enregistrée avant tout paiement et immuable après confirmation. Elle est réglée avant les charges des séances. Les corrections et annulations de paiements conservent leurs écritures historiques. Aucun faux cours, encaissement ou tarif historique n’est créé pour cette reprise.

La migration `20261128000900_opening_balances` ajoute le type de charge et les informations de reprise, rend la relation séance facultative uniquement pour ce type et adapte les contraintes financières avec audit obligatoire. Les charges existantes restent de type `SESSION`. Les soldes globaux comprennent l’ancien impayé ; les compteurs de séances et les montants des séances réalisées dans le mois l’excluent. Les encaissements restent comptés selon leur vraie date de paiement.

Vérifications réalisées :

- **274 tests unitaires dans 34 fichiers et 122 tests d’intégration dans 12 fichiers réussis**, soit **396 tests**. ESLint, TypeScript et validation du schéma Prisma réussis. Les intégrations ciblent exclusivement la base jetable gardée `centre_formation_test` sur `127.0.0.1:5435`.
- Couverture des validations et autorisations API, confirmations, double soumission et concurrence, unicité, précision au millime, date non future et paiements non antérieurs à la reprise, audit obligatoire, interdiction de réécriture/suppression et plafonds d’affectation. Les parcours mêlant un ancien impayé et de vraies séances, les corrections/annulations de paiements et les projections mensuelles ont réussi.
- Les deux images Linux `runner` et `tools` ont été reconstruites. L’image d’application a réussi le build Next.js et les assertions de packaging Prisma/Sharp et d’absence des outils de développement.
- Sur le seul projet Docker isolé `successway-validation-7f6cd244`, une base contenant les neuf migrations précédentes a reçu une fixture de séance réelle avec charge et paiement partiel. Le passage à dix migrations par `prisma migrate deploy` a conservé exactement les empreintes des anciens champs des professeurs, salles, séances, charges, reçus, affectations, paramètres/logo et administrateur. L’application a ensuite démarré en état sain.
- Le parcours des vraies API de l’image de production a réussi sur le port local `127.0.0.1:3118` en mode HTTP explicite : connexion administrateur, création d’un professeur de test, ancien impayé de **200 DT**, aperçu et enregistrement de **50 DT**, puis reste de **150 DT**, sans séance créée ni anomalie financière. Une seconde saisie d’ancien solde est refusée. La fiche professeur et le suivi des paiements affichent le même reste.
- L’image finale fait environ **302 Mio**, conserve l’utilisateur `1001:1001` et ne contient ni variable de secret d’exécution, ni fichier `.env`, ni certificat monté pour le build. Les secrets de test sont absents des journaux contrôlés. La pile isolée a ensuite été arrêtée, en conservant son volume.

La chaîne TLS locale du registre npm a nécessité le montage facultatif BuildKit `npm_ca`, alimenté par les certificats publics approuvés sur Windows et conservés sous `.local/`. Ce montage ne devient ni une variable persistante ni un fichier de l’image. Aucune vérification TLS n’a été désactivée. Un délai de connexion à Docker Hub a été contourné en sélectionnant le frontend Dockerfile déjà vérifié dans le cache par son digest ; les commandes habituelles du VPS ne nécessitent pas ces paramètres locaux.

La base réelle locale et le VPS n’ont reçu aucune migration ni donnée de reprise pendant ces essais. Aucun test Playwright ni navigateur automatisé n’a été lancé. Pour rendre cette saisie disponible sur le VPS, publier les fichiers puis suivre la procédure de mise à jour dans [DEPLOYMENT.md](../DEPLOYMENT.md), avec les deux images reconstruites et l’application arrêtée avant migration. Après utilisation d’un ancien solde, une ancienne image ignorant ce type de charge n’est plus un retour arrière compatible.

## Compte secrétaire avec tous les droits — validation du 7 décembre 2026

Le système existant accepte plusieurs comptes `AdminUser` actifs avec les mêmes autorisations. `scripts/docker/create-admin.ts` ajoute une commande serveur explicite pour créer un compte personnel, sans nouveau rôle, migration, route publique ou changement d’interface. L’image `tools` inclut ce script. L’initialisation du premier administrateur conserve son comportement : elle ne modifie aucun compte lorsqu’un administrateur existe déjà.

La commande valide et normalise l’identifiant, réutilise le hachage scrypt et reçoit le mot de passe exclusivement par saisie masquée avec confirmation ou par stdin explicite. Elle conserve le fuseau de base `Africa/Tunis`. Le compte et son audit `CREATION_COMPTE_ADMIN` sont insérés atomiquement sous le verrou d’initialisation existant. Une erreur annule les deux insertions. Un identifiant existant, y compris désactivé, est refusé ; aucun mot de passe n’est remplacé. L’audit d’une opération serveur n’est pas attribué à un autre utilisateur et ne contient aucun secret.

Résultats observés :

- **293 tests unitaires dans 35 fichiers réussis**, dont 19 nouveaux tests de création et de saisie. **25 tests d’intégration ciblés dans quatre fichiers réussis**, couvrant les comptes supplémentaires, l’authentification existante, la fondation et les opérations de production. ESLint, TypeScript et contrôle du diff réussis.
- Les six scénarios d’intégration du nouveau compte vérifient les empreintes de toutes les données métier et paramètres, avec une vraie fixture historique de séance terminée, charge, reçu et affectation sur la seule base jetable `centre_formation_test` sur `127.0.0.1:5435`. Les comptes préexistants sont comparés intégralement. Les doublons actifs/inactifs, deux créations concurrentes, la connexion, les révocations indépendantes de session et l’attribution d’une opération au nouvel utilisateur ont réussi.
- L’image Linux `successway-tools:secretary-validation` a été construite et la vraie commande tsx a créé un compte de test via stdin dans le seul projet Docker `successway-validation-7f6cd244`. Une seconde création du même identifiant a échoué sans changer son hachage ni ajouter d’audit. Les empreintes des anciens comptes, salles, professeurs, tarifs, récurrences, séances, charges, paiements, affectations, paramètres/logo et migrations sont restées identiques.
- Les **dix contrôles HTTP de production** ont réussi avec ce nouveau compte : connexion, cookie/session, accès aux API administrateur, refus d’une autre origine, accès anonyme refusé et révocation à la déconnexion. Aucun navigateur ni test Playwright utilisé. Les secrets de test sont absents des sorties et journaux contrôlés. La pile isolée a ensuite été arrêtée en conservant son volume.

Le premier essai du harnais Docker a échoué après création à cause des guillemets d’une requête du harnais ; ce défaut a été corrigé dans ce seul fichier local ignoré. L’exécution finale complète a réussi. Le bac à sable Windows empêche toujours tsx de lire le profil utilisateur (`uv_os_get_passwd ENOMEM`) ; la vérification CLI locale autorisée hors bac à sable et la vraie exécution Linux ont réussi.

Le build a aussi signalé des avis de dépendances préexistants : `npm audit --omit=dev` rapporte `cross-spawn` 7.0.6 avec une gravité critique pour des injections de commande sous Windows ; les avis précisent que les autres plateformes ne sont pas concernées. Le VPS et les outils testés ici fonctionnent sous Linux. [Avis principal](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [correctif complémentaire 7.1.1](https://github.com/advisories/GHSA-w3gc-668g-rf8f). L’audit complet ajoute un avis faible `minimatch` dans les dépendances de développement. Ces dépendances et le fichier de verrouillage n’ont pas été modifiés dans cet ajout ; leur mise à jour reste distincte de cette fonctionnalité.

Aucune création de compte ni autre écriture n’a été effectuée dans la base réelle locale ou sur le VPS. Publier les fichiers puis suivre [Ajouter un compte secrétaire](../DEPLOYMENT.md#ajouter-un-compte-secrétaire-avec-tous-les-droits). La construction du seul service `migrate` prépare l’image d’outillage sans exécuter de migration ; le lancement explicite du script avec `run --no-deps` ne redémarre ni l’application ni PostgreSQL.

## Buvette, stock, caisse et photocopies — validation du 7 décembre 2026

La nouvelle rubrique Buvette comprend tableau de bord, stock, achats, ventes, photocopies, pertes et produits défectueux, caisse. L’administrateur et la secrétaire utilisent les mêmes autorisations serveur et chaque opération conserve son auteur. Le module est indépendant du registre financier des professeurs.

| Ensemble | Fichiers créés ou modifiés |
| --- | --- |
| Schéma et contraintes | `prisma/schema.prisma`, `prisma/migrations/20261207001000_buvette/migration.sql` |
| Registre et calculs | `src/lib/buvette-ledger.ts`, `src/services/buvette.ts`, `src/services/buvette-read.ts`, `src/types/buvette.ts`, `src/validations/buvette.ts` |
| API protégées | `src/app/api/buvette/route.ts`, routes `categories`, `products`, `products/[id]`, `rates`, `operations`, `operations/[id]` |
| Pages et formulaires | `src/app/(admin)/buvette/page.tsx`, `src/app/(admin)/buvette/[section]/page.tsx`, `src/features/buvette/` |
| Navigation | `src/components/app-shell.tsx`, `src/lib/navigation.ts` |
| Vérifications | `tests/unit/buvette-ledger.test.ts`, `tests/unit/buvette-api.test.ts`, `tests/integration/buvette.test.ts`, garde de fixtures dans `tests/helpers/test-database.ts` |
| Guides | `docs/BUVETTE.md`, `docs/GUIDE_ADMIN.md`, `docs/ARCHITECTURE.md`, `README.md`, `DEPLOYMENT.md`, ce rapport |

La migration est entièrement additive. Elle crée les modèles dédiés et leurs protections, sans réécriture des tables existantes. Les documents achats/ventes/reprises/photocopies/pertes/consommations/caisse partagent un registre typé et des lignes, avec lots, révisions de valorisation, mouvements, corrections et commandes d’idempotence. Aucune dépendance, variable d’environnement ou secret supplémentaire n’est nécessaire ; la configuration Docker existante est réutilisée.

Les montants financiers sont stockés au millime. Le calcul FIFO utilise une arithmétique Decimal avec précision interne étendue et un arrondi cumulé par lot pour conserver exactement son coût total. Les prix de vente sont figés dans les lignes. Les apports, retraits et soldes initiaux n’entrent pas dans le chiffre d’affaires. Seuls les coûts vendus, achats de consommables, dépenses diverses et pertes de marchandises réduisent le bénéfice net ; le stock non vendu garde sa valeur et la consommation/perte de consommables n’ajoute pas une seconde dépense. Les périodes suivent Africa/Tunis.

Vérifications réalisées :

- **312 tests unitaires dans 37 fichiers réussis** et **143 tests d’intégration dans 14 fichiers réussis** lors des passages complets, soit **455 tests** comprenant les fonctions existantes du centre. Le passage ciblé final reprend les **15 scénarios buvette**, dont la correction d’achat, l’unité historique, les produits inactifs et le refus SQL d’une marchandise sans prix de vente. ESLint, TypeScript, validation Prisma et contrôle du diff réussis.
- Les intégrations sont limitées par leur garde à `centre_formation_test` sur `127.0.0.1:5435`. La migration finale a été appliquée depuis une base jetable neuve avec les onze migrations, sans reset ni migration de la base réelle. Le nettoyage des fixtures a été étendu aux seules nouvelles tables de cette base de test gardée.
- Couverture : reprises de stock et caisse, achat mixte multi-produit, coûts différents entre lots, ventes partielles/totales, statut Terminé et réapprovisionnement, interdiction de vendre des consommables, consommation et pertes sans deuxième dépense, photocopies mixtes et anciens tarifs, apports/retraits/dépenses, périodes et minuit à Tunis, corrections/annulations, reprise antérieure et versions FIFO, refus d’annuler un achat consommé, concurrence et idempotence, deux comptes équivalents, identité serveur et protections SQL. Une vraie fixture du centre avec séance, charge, paiement et affectation est comparée par empreinte avant/après les écritures de buvette.
- Les images Linux `runner` et `tools` ont été construites. Le build Next.js et les assertions de présence Prisma/Sharp et d’absence des outils de développement dans `runner` réussissent. L’image finale d’application fait environ **303 Mio**, conserve l’utilisateur `1001:1001` et n’embarque aucune variable de secret d’exécution.
- Sur le seul projet Docker `successway-validation-7f6cd244`, la migration **10 → 11** a été appliquée à une base déjà renseignée. Les empreintes de tous les anciens champs des comptes, salles, professeurs, tarifs, récurrences, séances, charges, paiements, affectations, paramètres/logo et anciens audits sont restées identiques. Les services de migration ont terminé avec succès avant le démarrage de l’application.
- Les vraies API de l’image de production, publiées uniquement sur le loopback local de validation, ont enregistré stock initial, solde initial100, achat mixte50, vente20 et photocopies8 : **caisse78**, coût vendu16 et bénéfice net7 avec5 de consommables. La perte de trois brownies retire **2,400 DT** du stock et du bénéfice, sans changer la caisse ; une consommation de papier ne crée pas une deuxième dépense.
- Les mêmes essais HTTP ont validé doubles soumissions sans doublon, refus de dépassement de stock, refus de vente d’un consommable, refus d’une autre origine, correction puis annulation de vente avec original conservé, et refus d’annuler un achat devenu nécessaire à des utilisations existantes. Un nouveau compte de secrétaire de test a pu utiliser les mêmes API, ajouter de l’argent et annuler une dépense créée par l’autre compte. Son identité est correctement conservée ; la déconnexion de l’autre compte ne le déconnecte pas.
- Après ces parcours, la recréation des conteneurs PostgreSQL/application a conservé les empreintes des données du centre et de toutes les tables de buvette, ainsi que la **caisse64**, le stock de brownies47 et sa valeur37,600 dans le scénario de test final. Le filtre des opérations annulées et les dix contrôles HTTP de production existants ont réussi. Les secrets aléatoires sont absents des sorties et journaux contrôlés. Le volume isolé est conservé après l’arrêt de la pile.

Incidents de test résolus : le premier brouillon SQL contenait une expression CASE non parenthésée dans une fonction ; sa transaction entière a été annulée et le statut de cette seule migration de test a été résolu avant correction. La migration finale a ensuite été exercée sur une base jetable neuve et sur le volume isolé contenant dix migrations. Le premier client HTTP de persistance a repris un ancien socket après recréation des conteneurs ; le contrôle avec des connexions neuves a réussi. Aucun de ces essais n’a ciblé la base réelle ou le VPS.

Les avis npm préexistants de `cross-spawn` pour Windows et de `minimatch` décrits dans la section précédente restent distincts de ce module ; aucun paquet ni verrouillage n’a été modifié et aucun audit fix forcé n’a été lancé. Le montage facultatif de certificats publics approuvés a été réutilisé pour le build local, sans désactiver TLS ni inclure ce fichier dans les images.

Aucun test Playwright, navigateur automatisé, publication Git ou déploiement VPS n’a été effectué. Les parcours visuels sur ordinateur/mobile restent à valider par l’utilisateur avant production. Le [guide de la buvette](BUVETTE.md) décrit la première saisie et les calculs ; la [procédure de déploiement](../DEPLOYMENT.md#module-buvette--mise-à-jour-non-destructive) prévoit sauvegarde, arrêt de l’application, migration puis reprise, avec les secrets et volumes existants conservés.
