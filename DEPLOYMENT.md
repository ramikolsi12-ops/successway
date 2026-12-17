# SuccessWay — exécution Docker de production

Ce guide prépare l’installation dans `/opt/successway` sur le VPS Contabo Ubuntu 24.04 prévu pour l’application : 4 vCPU, 8 Go de RAM et 100 Go de stockage. Docker Engine et le plugin Docker Compose doivent déjà être installés. Les commandes ci-dessous sont des commandes **Bash à exécuter sur ce serveur**, après relecture de leur cible ; elles n’ont pas été exécutées sur le VPS pendant cette phase.

La configuration par défaut conserve l’origine `https://gestion.successway.tn` et ne publie l’application que sur le loopback du VPS. Faire pointer le DNS vers l’IP ne suffit pas à rendre ce mode accessible : il faut ensuite un reverse proxy, comme Apache, et un certificat TLS. Ce guide ne configure ni Apache, ni DNS, ni TLS, ni sauvegarde Google Drive, ni pipeline GitLab CI/CD. L’option ci-dessous permet séparément un accès HTTP direct par l’IP, sans DNS ni reverse proxy.

## Option : accès direct en HTTP par l’IP du VPS

Utiliser cette section uniquement si l’accès souhaité est `http://IP_DU_VPS`. Le mode HTTPS reste le choix par défaut des fichiers fournis. Remplacer **`IP_DU_VPS` par l’adresse IPv4 publique réelle du VPS**, sans chemin et sans `:3000` : cette option publie le port public `80`. Le fichier `docker-compose.http.yml` s’ajoute au fichier de production ; il conserve le port privé `127.0.0.1:3000` et le même volume PostgreSQL. Utiliser Docker Compose 2.20 ou ultérieur.

**En HTTP, les identifiants, les sessions et les données transitent sans chiffrement et peuvent être interceptés.** Les cookies de session ne portent alors pas l’attribut `Secure`. [Documentation NextAuth sur les cookies](https://next-auth.js.org/configuration/options#usesecurecookies).

Sur une première publication, le port TCP `80` doit être libre sur le VPS et autorisé pour les clients souhaités dans les règles réseau du fournisseur, si elles sont activées. Conserver les accès SSH existants. Les ports publiés par Docker peuvent contourner les règles habituelles UFW : ne pas considérer UFW seul comme un filtrage suffisant de ces ports. [Documentation Docker sur UFW](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw).

### Configurer l’origine sans remplacer les secrets

Après avoir cloné ou mis à jour le dépôt dans `/opt/successway` avec les fichiers de cette version :

```bash
cd /opt/successway
set +x
if [[ ! -e .env.production && ! -L .env.production ]]; then
  bash scripts/docker/create-production-env.sh
fi
chmod 600 .env.production
nano .env.production
```

Dans l’éditeur, modifier **uniquement** l’origine et l’option suivante ; ajouter la seconde ligne si elle n’existe pas :

```dotenv
NEXTAUTH_URL=http://IP_DU_VPS
ALLOW_INSECURE_HTTP=true
```

Conserver exactement `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD`, `DATABASE_URL` et `NEXTAUTH_SECRET` s’ils existent déjà. Ne pas recopier le modèle, ne pas régénérer les secrets et ne pas supprimer le volume pour changer d’adresse. L’autorisation HTTP exige exactement `true` et une IP littérale ; elle n’autorise pas un domaine distant en HTTP. Si `nano` n’est pas disponible, utiliser l’éditeur habituel du serveur.

### Construire et lancer en mode HTTP

```bash
(
  set -euo pipefail
  cd /opt/successway
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml config --quiet
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml build app migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml up -d --wait app
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml ps -a
)
```

Les migrations restent obligatoires avant le démarrage de l’application. Si l’installation contient déjà un administrateur, conserver ce compte. Sinon, après la réussite des migrations :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml --profile tools run --rm --no-deps admin
```

Les deux saisies du mot de passe sont masquées. `--no-deps` évite de relancer les migrations pendant que l’application fonctionne ; la base et les migrations doivent donc déjà être prêtes. Sans terminal interactif Docker, utiliser cette variante stdin :

```bash
(
  set +x
  set -euo pipefail
  cd /opt/successway
  IFS= read -r -s -p 'Nouveau mot de passe administrateur : ' production_admin_password
  printf '\n'
  printf '%s\n' "$production_admin_password" | docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml --profile tools run --rm --no-deps -T admin
  unset production_admin_password
)
```

### Vérifier l’accès par IP

```bash
cd /opt/successway
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml ps -a
docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml logs --tail=100 app migrate db
```

Le contrôle local attendu est `200` avec `{"status":"ok"}`. `ps` doit montrer le port public `80` pour l’application et aucun port PostgreSQL publié. Ouvrir ensuite **`http://IP_DU_VPS`** dans le navigateur, avec la même adresse que `NEXTAUTH_URL`, puis se connecter. Aucun enregistrement DNS, Apache ou certificat n’est nécessaire pour cette option HTTP. Ces vérifications sur le VPS restent à exécuter ; elles ne sont pas un résultat de déploiement déjà réalisé.

### Arrêter, redémarrer ou mettre à jour le mode HTTP

Conserver les deux fichiers Compose dans chaque commande de ce mode. Pour un simple arrêt et redémarrage :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml stop app
docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml up -d --wait app
```

Pour une mise à jour du dépôt et des images, conserver les mêmes secrets et prévoir la même maintenance et sauvegarde que pour le mode HTTPS :

```bash
(
  set -euo pipefail
  cd /opt/successway
  previous_commit="$(git rev-parse HEAD)"
  previous_app_image="$(docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml images -q app)"
  test -n "$previous_app_image"
  previous_app_tag="successway-app:avant-$(date -u +%Y%m%dT%H%M%SZ)"
  docker image tag "$previous_app_image" "$previous_app_tag"
  printf 'Version précédente : %s\nImage conservée : %s\n' "$previous_commit" "$previous_app_tag"

  git pull --ff-only
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml config --quiet
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml build app migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml up -d --wait db
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml stop app
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml up --no-deps --force-recreate --exit-code-from migrate migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml up -d --wait app
  curl --fail --silent --show-error http://127.0.0.1:3000/api/health
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml ps -a
)
```

L’application est arrêtée avant les migrations ; une erreur empêche son redémarrage. Le projet reste `successway` et le volume `successway_postgres_data` est conservé.

### Passer ensuite au domaine HTTPS

Conserver les secrets et le volume existants. Dans `.env.production`, définir `NEXTAUTH_URL=https://gestion.successway.tn` et `ALLOW_INSECURE_HTTP=false`, puis revenir au seul fichier de production :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait app
```

La recréation de l’application retire sa publication HTTP sur le port 80, ce qui libère ce port pour le futur Apache. L’application reste disponible pour le reverse proxy sur `127.0.0.1:3000`. Le domaine exige ensuite son enregistrement DNS, un VirtualHost Apache transmettant les requêtes à cette adresse et un certificat TLS. Ces configurations serveur restent à réaliser séparément.

Les sections de commandes ci-dessous décrivent la **configuration HTTPS par défaut**, avec le seul fichier de production ; ne pas mélanger ces commandes avec celles du mode HTTP/IP.

## Organisation et persistance

- `app` exécute la compilation Next.js de production avec un utilisateur non privilégié. Le processus écoute sur `0.0.0.0:3000` dans son conteneur. La configuration par défaut publie uniquement `127.0.0.1:3000` ; l’option HTTP/IP ajoute `0.0.0.0:80`.
- `db` utilise PostgreSQL 17. Son port n’est pas publié sur l’hôte. Les services communiquent par leur réseau Docker ; l’application utilise le nom de service `db`, pas `localhost`, pour joindre PostgreSQL.
- `migrate` applique les migrations Prisma dans un conteneur ponctuel distinct. L’application attend la disponibilité de PostgreSQL et la réussite des migrations avant de démarrer.
- `admin`, dans le profil `tools`, sert uniquement à l’initialisation contrôlée du premier administrateur. Il ne s’exécute pas à chaque démarrage.
- Le volume PostgreSQL contient les professeurs, réservations, récurrences, tarifs historiques, paiements, affectations, audits, comptes et paramètres. Le logo du centre est stocké dans `AppSetting`, dans cette même base ; aucun répertoire d’uploads séparé n’est nécessaire.
- Le fuseau métier et les conteneurs utilisent `Africa/Tunis`. Les montants restent en dinars tunisiens avec trois décimales.

Une recréation des conteneurs conserve le volume nommé. Le volume reste néanmoins sur le disque du VPS : il ne remplace pas une sauvegarde. Les sauvegardes, leur stockage extérieur et la restauration feront l’objet d’une étape séparée.

Le fichier est `docker-compose.prod.yml`, le projet Compose est `successway`, le réseau interne est `successway_backend` et le volume persistant est `successway_postgres_data`. Le réseau `backend` est un bridge avec `internal: true`, réservé à PostgreSQL, à l’application et aux opérations. L’application rejoint aussi le bridge `successway_web` pour permettre la publication sur le loopback de l’hôte ; PostgreSQL ne rejoint pas ce réseau et ne publie aucun port. Les images locales sont `successway-app:production` et `successway-tools:production` avec le tag généré par défaut ; `APP_IMAGE_TAG` permet de choisir un autre tag cohérent pour les deux images.

L’image `runner` repose sur Node.js 24 Debian Bookworm et contient la sortie Next.js `standalone`, ses ressources statiques et les dépendances natives Linux nécessaires, dont `sharp`. L’image `tools` conserve séparément la CLI Prisma et les sources d’initialisation. Les deux s’exécutent avec l’UID/GID `1001:1001`. Les dépendances sont installées dans Docker avec le fichier de verrouillage ; les `node_modules` Windows et les sorties `.next` locales ne sont pas réutilisés.

Les workers de construction Next.js sont limités à deux pour limiter les pointes de mémoire. Le système de fichiers des conteneurs d’application et d’outillage est en lecture seule, avec des répertoires temporaires en mémoire. Le cache Next.js est temporaire ; les données durables restent dans PostgreSQL.

## Préparer le dépôt

Utiliser un compte autorisé à administrer Docker. Vérifier les outils disponibles :

```bash
docker version
docker compose version
git --version
openssl version
curl --version
```

Si Git, OpenSSL ou curl manquent, les installer avec les paquets Ubuntu correspondants avant de continuer. Aucun Node.js ni PostgreSQL installé directement sur le VPS n’est nécessaire pour exécuter les conteneurs.

Le dépôt configuré est `https://github.com/ramikolsi12-ops/successway.git`. Ne pas incorporer de mot de passe ou de jeton d’accès dans son URL ; utiliser l’accès Git configuré pour ce serveur si le dépôt est privé. Publier les fichiers de cette phase dans le dépôt avant de le cloner sur le VPS.

```bash
sudo install -d -m 0750 -o "$(id -un)" -g "$(id -gn)" /opt/successway
git clone https://github.com/ramikolsi12-ops/successway.git /opt/successway
cd /opt/successway
```

Cette installation prévoit une base de production neuve. Elle n’importe aucune donnée depuis le poste local et ne synchronise pas ses fichiers `.env`. La reprise d’une base existante nécessite une procédure et une autorisation séparées, avec inventaire, sauvegarde et restauration vérifiée ; ne pas la remplacer par une initialisation ou un effacement du volume.

## Variables et secrets

La configuration de production doit rester dans `/opt/successway/.env.production`, hors Git, avec les permissions `600`. Elle ne doit pas être copiée dans l’image ou son contexte de construction. Les secrets sont fournis aux conteneurs au démarrage, jamais par un argument de construction Docker ou une variable `NEXT_PUBLIC_*`.

| Variable | Utilisation |
| --- | --- |
| `POSTGRES_USER`, `POSTGRES_DB` | Compte et base initialisés par PostgreSQL lors de la première création du volume. |
| `POSTGRES_PASSWORD` | Secret aléatoire propre à cette base de production. |
| `DATABASE_URL` | Connexion interne à `db:5432`, cohérente avec les trois variables PostgreSQL. |
| `NEXTAUTH_URL` | `https://gestion.successway.tn` par défaut ; une origine HTTP avec IP littérale seulement dans le mode optionnel décrit plus haut. |
| `ALLOW_INSECURE_HTTP` | `false` par défaut ; exactement `true` pour autoriser volontairement HTTP sur une IP distante en production. |
| `NEXTAUTH_SECRET` | Secret aléatoire distinct du mot de passe PostgreSQL, d’au moins 32 caractères. |
| `ADMIN_IDENTIFIER` | Identifiant du premier administrateur, utilisé par l’outil d’initialisation. |
| `APP_IMAGE_TAG` | Tag des images locales, `production` par défaut. |
| `TZ` | `Africa/Tunis`, fixé par Compose. |
| `NODE_ENV` | `production`, fixé par Compose. |
| `NEXT_TELEMETRY_DISABLED` | `1`, fixé par Compose. |

Le mot de passe administrateur n’appartient pas au fichier `.env.production`. Sa saisie se fait uniquement lors de l’initialisation, sans valeur passée sur la ligne de commande, dans l’historique Bash ou dans les journaux.

Ne pas recopier les secrets dans une sortie de commande, des journaux ou une conversation. Pour vérifier une configuration Compose, utiliser sa validation silencieuse plutôt qu’un rendu complet qui afficherait les variables interpolées. Ne pas utiliser `set -x` pendant les opérations de configuration. Ne pas modifier les secrets PostgreSQL d’un volume déjà initialisé en éditant simplement le fichier : les variables d’initialisation ne changent pas le mot de passe d’un rôle existant.

Sur la première installation, générer le fichier avec le script fourni. Il utilise `openssl rand -hex 32` pour PostgreSQL et `openssl rand -hex 48` pour l’authentification, écrit directement les valeurs dans le fichier avec un masque `077`, applique `600` et n’affiche aucun secret. Il refuse d’écraser un fichier existant, y compris un lien symbolique. Ne pas copier au préalable le modèle `.env.production.example` vers sa destination : il contient des valeurs d’exemple et empêcherait cette génération.

```bash
cd /opt/successway
set +x
if [[ ! -e .env.production && ! -L .env.production ]]; then
  bash scripts/docker/create-production-env.sh
fi
stat -c '%a %U %n' .env.production
docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet
```

Le résultat de `stat` doit indiquer `600`. Pour une installation déjà configurée, conserver son fichier et ses secrets ; exécuter seulement la vérification des permissions et la validation Compose. La validation silencieuse contrôle le fichier Compose et ses variables requises ; elle ne remplace pas le contrôle de connexion effectué au démarrage.

## Construire et démarrer — configuration HTTPS

Depuis le dépôt configuré :

```bash
(
  set -euo pipefail
  cd /opt/successway
  docker compose --env-file .env.production -f docker-compose.prod.yml build app migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait app
  docker compose --env-file .env.production -f docker-compose.prod.yml ps -a
)
```

La construction produit l’image d’application et l’image d’outillage. La commande de démarrage lance `db`, attend son contrôle de santé, lance `migrate`, puis démarre `app` uniquement si les migrations se terminent avec le code `0`. `migrate` applique `prisma migrate deploy` ; il ne lance ni `migrate reset` ni une suppression des données. Un conteneur `migrate` terminé avec `Exited (0)` est l’état attendu. `--wait` attend la santé des services persistants `app` et `db` ; le service ponctuel `migrate` est validé par sa réussite, pas par un état « running » durable.

Si la construction ou les migrations échouent, arrêter cette procédure et examiner les journaux. Ne pas démarrer manuellement l’application en contournant ses dépendances. Ne pas remplacer ces commandes par le Compose local `compose.yaml`, qui a un autre projet et une autre publication PostgreSQL.

## Module Buvette — mise à jour non destructive

La migration additive `20261207001000_buvette` est la onzième migration. Elle crée uniquement les tables, types, index et protections propres à la buvette, des liens vers les utilisateurs existants et un audit d’installation. Aucun professeur, salle, séance, paiement, compte ou paramètre existant n’est réécrit. Aucune variable ni secret supplémentaire n’est nécessaire.

Avant la production, valider les parcours de saisie décrits dans [BUVETTE.md](docs/BUVETTE.md) et disposer d’une sauvegarde dont la restauration a été vérifiée sur une base isolée. Les tests locaux ne constituent pas un déploiement ni une validation visuelle par le responsable du centre. Publier ensuite la version validée dans Git. Ne pas démarrer cette version contre une base dont la migration n’a pas réussi.

Pour le VPS existant en mode HTTP, cette procédure conserve les mêmes secrets et le même volume. Elle construit les deux images avant la maintenance, arrête l’application, sauvegarde la base puis applique la migration. Le sous-shell s’arrête à la première erreur. **Le contrôle `pg_restore --list` vérifie la lisibilité de l’archive ; il ne remplace pas un essai de restauration isolé.**

```bash
(
  set +x
  set -euo pipefail
  cd /opt/successway
  dc() {
    docker compose --env-file .env.production \
      -f docker-compose.prod.yml -f docker-compose.http.yml "$@"
  }
  previous_commit="$(git rev-parse HEAD)"
  previous_image="$(dc images -q app)"
  test -n "$previous_image"
  previous_tag="successway-app:avant-buvette-$(date -u +%Y%m%dT%H%M%SZ)"
  docker image tag "$previous_image" "$previous_tag"
  printf 'Version précédente : %s\nImage conservée : %s\n' "$previous_commit" "$previous_tag"

  git pull --ff-only
  dc config --quiet
  dc build app migrate
  dc up -d --wait db

  umask 077
  mkdir -p "$HOME/successway-backups"
  buvette_backup="$HOME/successway-backups/avant-buvette-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dc stop app
  dc exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$buvette_backup.partial"
  test -s "$buvette_backup.partial"
  dc exec -T db pg_restore --list < "$buvette_backup.partial" > /dev/null
  mv -- "$buvette_backup.partial" "$buvette_backup"
  printf 'Sauvegarde : %s\n' "$buvette_backup"

  dc up --no-deps --force-recreate --exit-code-from migrate migrate
  dc up -d --wait app
  curl --fail --silent --show-error http://127.0.0.1:3000/api/health
  dc ps -a
)
```

Pour une installation HTTPS, retirer uniquement `-f docker-compose.http.yml` de la fonction `dc`. Ne pas remplacer `.env.production`, ne pas changer le nom du projet et ne pas supprimer son volume. Aucune commande `migrate reset`, aucun `down --volumes` ni nettoyage de données n’est requis ou autorisé par cette procédure. Si elle échoue après l’arrêt de l’application, examiner l’erreur et les journaux avant de reprendre ; ne pas contourner une migration échouée.

Après mise à jour, vérifier la connexion avec les deux comptes, les pages et soldes existants du centre puis le nouveau menu **Buvette**. Le module démarre sans produits, tarifs de photocopies ni fonds de caisse inventés. Saisir les données réelles de départ selon le guide. Télécharger une copie privée de la sauvegarde hors du VPS. Les protections de conservation de l’historique s’appliquent aussi à la buvette ; les anciennes commandes ponctuelles de vidage des modules du centre ne constituent pas une procédure de remise à zéro de cette version.

## Gestion financière privée — migration et déploiement manuel

Le guide fonctionnel est [GESTION-FINANCIERE.md](docs/GESTION-FINANCIERE.md). La correction de la dette ajoute `20261217001000_debt_references` : trois nouvelles tables, sans conversion ni réinitialisation des dettes existantes. Si la phase privée n’est pas encore installée, `20261216001000_private_finance` sera également appliquée. Les douze anciennes migrations restent inchangées. Les comptes, mots de passe, secrets et permissions existants sont conservés. Aucune variable d’environnement supplémentaire n’est nécessaire. Le [compte rendu de cette correction](docs/CORRECTION-DETTE-REFERENCE.md) décrit les vérifications et limites.

Une répétition faite avec l’ancien code ne valide pas cette version. Après son commit et son envoi au dépôt par l’opérateur, recommencer les étapes ci-dessous avec de nouvelles images et une **nouvelle sauvegarde figée**. Ne pas réutiliser l’ancien script ponctuel `.local/private-finance/deploy-verified.sh`, ses images ou son attestation de commit pour cette correction. Aucune étape de ce guide ne réinitialise la dette applicative ; la nouvelle référence nécessite ensuite une confirmation dans l’interface propriétaire.

**Ne pas exécuter cette procédure avant validation de la version et autorisation du déploiement.** Les commandes ci-dessous sont destinées à l’opérateur sur le VPS ; elles n’ont pas été exécutées sur la production pendant le développement. Le test local porte sur une archive de données fictives. Il faut encore restaurer et comparer une sauvegarde de la production réelle avant sa migration. Ne jamais utiliser cette copie pour des tests qui enverraient des messages ou connecteraient des services externes.

Les exemples conservent le mode HTTP actuel, `/opt/successway`, les services `app`, `db`, `migrate`, `admin` et le volume du projet existant. Pour le mode HTTPS déjà installé, retirer seulement `-f docker-compose.http.yml` de `dc` et du retour arrière. Ne pas changer `.env.production`, le nom du projet ou les volumes. Vérifier l’espace disponible pour l’archive et une copie PostgreSQL complète. Arrêter également tout autre outil qui écrit manuellement dans cette base pendant la fenêtre de maintenance.

### 1. Préparer les images et geler les écritures

Dans une session Bash sur le VPS, garder les variables de cette session pour les étapes suivantes. Vérifier visuellement que `dc ps -a` désigne bien les conteneurs de l’installation actuelle avant de continuer.

```bash
cd /opt/successway
set +x
set -euo pipefail
umask 077
dc() {
  docker compose -p successway --env-file .env.production \
    -f docker-compose.prod.yml -f docker-compose.http.yml "$@"
}
dc config --quiet
dc ps -a
test -z "$(git status --porcelain)"
previous_commit="$(git rev-parse HEAD)"
original_app="$(dc ps -q app)"
test -n "$original_app"
test "$(docker inspect "$original_app" --format '{{.State.Running}}')" = true
previous_image="$(docker inspect "$original_app" --format '{{.Image}}')"
test -n "$previous_image"
previous_tag="successway-app:avant-finance-$(date -u +%Y%m%dT%H%M%SZ)"
docker image tag "$previous_image" "$previous_tag"
printf 'Commit précédent : %s\nImage conservée : %s\n' "$previous_commit" "$previous_tag"
dc exec -T db sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT migration_name, finished_at IS NOT NULL AS terminee,
       rolled_back_at IS NOT NULL AS annulee
FROM "_prisma_migrations" ORDER BY started_at DESC LIMIT 5;
SQL

git pull --ff-only
dc config --quiet
git diff "$previous_commit" -- prisma/migrations
# Relire le SQL additif. Toute divergence ou migration inattendue impose un diagnostic.
dc build app migrate
tools_image="$(dc config --images migrate | awk '/^successway-tools:/ { print }' | sort -u)"
test -n "$tools_image"
app_image="$(dc config --images app | awk '/^successway-app:/ { print }' | sort -u)"
test -n "$app_image"
dc up -d --wait db

finance_work="$HOME/successway-backups/finance-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$finance_work"
chmod 700 "$finance_work"
git rev-parse HEAD > "$finance_work/tested-commit.txt"
docker image inspect "$tools_image" --format '{{.Id}}' > "$finance_work/tools-image-id.txt"
docker image inspect "$app_image" --format '{{.Id}}' > "$finance_work/app-image-id.txt"
production_db="$(dc exec -T db sh -c 'printf %s "$POSTGRES_DB"')"
test -n "$production_db"
production_container="$(dc ps -q db)"
test "$(docker inspect "$production_container" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')" = successway_postgres_data
dc run --rm --no-deps -T -e EXPECTED_DATABASE="$production_db" migrate node -e 'const u=new URL(process.env.DATABASE_URL); if(u.hostname!=="db" || decodeURIComponent(u.pathname.slice(1))!==process.env.EXPECTED_DATABASE) process.exit(1);'
dc stop app
dc run --rm --no-deps -T migrate node scripts/docker/finance-integrity.mjs \
  --expected-database "$production_db" > "$finance_work/production-before.json"
dc exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "$finance_work/database.dump.partial"
test -s "$finance_work/database.dump.partial"
dc exec -T db pg_restore --list < "$finance_work/database.dump.partial" > /dev/null
mv -- "$finance_work/database.dump.partial" "$finance_work/database.dump"
sha256sum "$finance_work/database.dump" > "$finance_work/database.dump.sha256"
printf 'Archive privée à copier hors du VPS : %s/database.dump\n' "$finance_work"

# Ce fichier permet de revenir à l’application précédente sans retirer les nouvelles tables.
cat > "$finance_work/rollback.yml" <<EOF
services:
  app:
    image: $previous_tag
EOF
```

L’application reste arrêtée jusqu’à la fin des comparaisons, afin que le bilan avant sauvegarde reste comparable. `pg_restore --list` prouve uniquement que l’archive est lisible ; la restauration réelle ci-dessous reste obligatoire. Les logos sont dans `AppSetting` et sont inclus dans l’archive ; cette application n’a pas de répertoire métier persistant supplémentaire à copier.

Depuis **PowerShell sur le PC**, remplacer `finance-HORODATAGE` par le dossier affiché, et conserver une copie privée indépendante du VPS :

```powershell
scp deploy@77.216.137.139:/home/deploy/successway-backups/finance-HORODATAGE/database.dump "$env:USERPROFILE\Downloads\successway-avant-finance.dump"
Get-FileHash -Algorithm SHA256 "$env:USERPROFILE\Downloads\successway-avant-finance.dump"
```

Sur le VPS, `cat "$finance_work/database.dump.sha256"` permet de comparer l’empreinte. Ne pas placer l’archive, les rapports ou les fichiers d’environnement dans Git. Conserver la sauvegarde et sa copie indépendante pendant tout le déploiement et après sa validation.

### 2. Restaurer et migrer une copie isolée

Toujours dans la même session Bash du VPS : cette copie utilise un **nouveau projet, un nouveau volume et une nouvelle base**, sans publier PostgreSQL et sans lancer l’application. Aucun `pg_restore` de cette procédure ne vise le service `dc db` de production.

```bash
rehearsal_project="successway-finance-check-$(date -u +%Y%m%d%H%M%S)"
if docker volume inspect "${rehearsal_project}_postgres_data" >/dev/null 2>&1; then
  printf 'Un volume de répétition existe déjà : arrêter et choisir un projet distinct.\n' >&2
  exit 1
fi
restore_password="$(openssl rand -hex 32)"
restore_auth_secret="$(openssl rand -hex 32)"
{
  printf 'POSTGRES_USER=finance_restore\nPOSTGRES_DB=successway_finance_restore\n'
  printf 'POSTGRES_PASSWORD=%s\n' "$restore_password"
  printf 'DATABASE_URL=postgresql://finance_restore:%s@db:5432/successway_finance_restore?schema=public\n' "$restore_password"
  printf 'NEXTAUTH_URL=http://localhost:3119\nNEXTAUTH_SECRET=%s\n' "$restore_auth_secret"
  printf 'ALLOW_INSECURE_HTTP=true\nAPP_IMAGE_TAG=%s\n' "${tools_image#successway-tools:}"
} > "$finance_work/restore.env"
unset restore_password restore_auth_secret
tc() {
  env -u DATABASE_URL -u POSTGRES_USER -u POSTGRES_PASSWORD -u POSTGRES_DB \
    -u NEXTAUTH_URL -u NEXTAUTH_SECRET -u APP_IMAGE_TAG -u ALLOW_INSECURE_HTTP \
    docker compose -p "$rehearsal_project" --env-file "$finance_work/restore.env" \
    -f docker-compose.prod.yml "$@"
}
tc config --quiet
tc up -d --wait db
test "$(tc ps -q db)" != "$(dc ps -q db)"
test "$(docker inspect "$(tc ps -q db)" --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')" = "${rehearsal_project}_postgres_data"
test "$(tc exec -T db sh -c 'printf %s "$POSTGRES_DB"')" = successway_finance_restore
tc exec -T db sh -c \
  'test "$POSTGRES_DB" = successway_finance_restore && exec pg_restore --exit-on-error --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < "$finance_work/database.dump"
tc run --rm --no-deps -T migrate node scripts/docker/finance-integrity.mjs \
  --expected-database successway_finance_restore > "$finance_work/restored-before.json"

compare_finance() {
  docker run --rm --network none --read-only --user "$(id -u):$(id -g)" \
    --mount "type=bind,src=$finance_work,dst=/checks,readonly" \
    "$tools_image" node scripts/docker/compare-finance-integrity.mjs "/checks/$1" "/checks/$2"
}
compare_finance production-before.json restored-before.json
tc run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate deploy
tc run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate status
tc run --rm --no-deps -T migrate node scripts/docker/finance-integrity.mjs \
  --expected-database successway_finance_restore > "$finance_work/restored-after.json"
compare_finance restored-before.json restored-after.json
tc stop db
```

Le comparateur vérifie les nombres de lignes, toutes les valeurs et relations par empreintes de chaque table déjà présente : 24 tables opérationnelles, les 8 tables privées si elles existent et les 3 tables de références si cette migration a déjà été appliquée. Il contrôle aussi sept agrégats (charges, encaissements, affectations, caisse buvette, quantité/coût de stock et bénéfice buvette), et les anciennes migrations/checksums. Pour une installation à douze migrations, les **32 tables antérieures**, y compris salaires, logement, agriculture, apports, configurations et audits privés, doivent être identiques. Il ne compare pas la nouvelle ligne de suivi de migration comme une donnée métier. Les rapports restent privés et ne contiennent ni mots de passe ni lignes personnelles, seulement des empreintes, compteurs et agrégats.

Tout écart, schéma divergent, migration échouée ou résultat inexpliqué impose l’arrêt du déploiement : garder la production arrêtée le temps du diagnostic ou revenir à l’ancienne application. Ne pas faire `migrate reset`, `db push`, `migrate resolve` improvisé, seed, suppression de table/volume ou restauration sur la production pour contourner le problème. La copie isolée et son volume sont conservés ; aucune suppression n’est nécessaire.

### 3. Migrer la production, accorder l’accès privé et démarrer

Continuer uniquement si l’archive a une copie indépendante vérifiée et si les comparaisons de restauration et de migration ont réussi. Les noms de base et l’état des conteneurs doivent toujours correspondre à ceux vérifiés à l’étape1.

```bash
read -r -p 'SHA256 lu sur la copie telechargee sur le PC : ' independent_sha
expected_sha="$(sha256sum "$finance_work/database.dump" | awk '{print $1}')"
[[ "$independent_sha" =~ ^[A-Fa-f0-9]{64}$ ]]
test "${independent_sha,,}" = "$expected_sha"
test "$(cat "$finance_work/tested-commit.txt")" = "$(git rev-parse HEAD)"
test -z "$(git status --porcelain)"
test "$(docker image inspect "$tools_image" --format '{{.Id}}')" = "$(cat "$finance_work/tools-image-id.txt")"
test "$(docker image inspect "$app_image" --format '{{.Id}}')" = "$(cat "$finance_work/app-image-id.txt")"
test "$(docker inspect "$original_app" --format '{{.State.Running}}')" = false
test "$(dc exec -T db sh -c 'printf %s "$POSTGRES_DB"')" = "$production_db"
test "$(dc ps -q db)" = "$production_container"
dc run --rm --no-deps -T migrate node scripts/docker/finance-integrity.mjs \
  --expected-database "$production_db" > "$finance_work/production-still-frozen.json"
compare_finance production-before.json production-still-frozen.json
dc up --no-deps --force-recreate --exit-code-from migrate migrate
dc run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate status
dc run --rm --no-deps -T migrate node scripts/docker/finance-integrity.mjs \
  --expected-database "$production_db" > "$finance_work/production-after.json"
compare_finance production-before.json production-after.json

finance_owner=administrateur
# Seulement si la capacité privée n’a pas déjà été accordée à ce propriétaire.
dc run --rm --no-deps -T admin node node_modules/tsx/dist/cli.mjs \
  scripts/docker/private-finance-access.ts --identifier "$finance_owner" \
  --confirm-identifier "$finance_owner" --database-name "$production_db" --grant

dc up -d --no-deps --force-recreate --wait app
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
dc ps -a
dc logs --tail 80 app migrate
```

Après le démarrage, vérifier avec **les deux comptes** les salles, professeurs, séances, encaissements, anciens impayés, produits, stocks, achats, ventes, copies, pertes et solde de caisse. Les deux conservent les fonctionnalités existantes. Seul le propriétaire doit voir **Gestion financière** et ses six vues. Avec la secrétaire, vérifier également qu’une URL privée directe ne montre aucune donnée et que `GET /api/gestion-financiere` renvoie403. Avec un visiteur, cette API renvoie401.

Sur une première installation, le module démarre sans salaire, contributeur, dette ou chiffre fictif. Sur une installation existante, les données privées et la signification de l’ancienne dette sont conservées. Le propriétaire peut ensuite choisir **Redéfinir la dette restante actuelle**, saisir le montant réel et confirmer : cette opération crée une référence avec l’heure serveur et commence avec une contribution nulle. **Corriger le montant de référence** conserve l’instant et les variations ; **Ajouter une nouvelle dette** augmente le montant à couvrir sans changer la référence. Ces actions ne doivent pas être faites pour simplement tester la production. Le propriétaire conserve son mot de passe existant. Pour révoquer la capacité plus tard, utiliser `--revoke`. Il n’existe pas d’API web permettant à la secrétaire d’accorder ce droit.

Les inventaires avant/après doivent être comparés **avant** les connexions et nouvelles saisies : une connexion réussie modifie légitimement `lastLoginAt`. Ne pas présenter cette variation ultérieure comme une perte de données ou ignorer d’autres différences sans diagnostic.

### Retour arrière sans effacement

Si la migration additive est terminée mais que la nouvelle application échoue, utiliser l’image conservée, en gardant les nouvelles tables et les données. Le même volume reste monté :

Si une nouvelle référence a déjà été enregistrée avec cette version, une image ancienne ne sait pas la lire. Avant de la relancer, suspendre l’accès privé du propriétaire avec l’outil actuel ; les autres fonctions et les droits opérationnels de la secrétaire sont conservés. Ne rétablir la capacité qu’après retour à la version corrigée et vérification des références.

```bash
# Nécessaire pour un retour à une image qui ignore les nouvelles références.
dc run --rm --no-deps -T admin node node_modules/tsx/dist/cli.mjs \
  scripts/docker/private-finance-access.ts --identifier administrateur \
  --confirm-identifier administrateur --database-name "$production_db" --revoke

docker compose -p successway --env-file .env.production \
  -f docker-compose.prod.yml -f docker-compose.http.yml \
  -f "$finance_work/rollback.yml" up -d --no-deps --wait app
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
```

Ne pas supprimer les nouvelles tables et ne pas relancer automatiquement les migrations ou une restauration complète. Restaurer une ancienne archive sur la production effacerait les opérations effectuées depuis cette sauvegarde : cela nécessite une décision explicite, une sauvegarde de l’état actuel et une procédure séparée. Conserver le tag d’image précédente, l’archive, sa copie indépendante et les rapports privés.

## Reprise d’un ancien impayé

La fonctionnalité **Saisir un ancien solde** nécessite la migration additive `20261128000900_opening_balances`. Pour un VPS déjà installé, suivre la procédure de mise à jour de ce guide : construire les deux images, arrêter l’application, appliquer les migrations puis redémarrer après réussite. Conserver les secrets et le volume existants. Après l’enregistrement d’une reprise, une ancienne version qui ignore ces dettes n’est plus un retour arrière compatible.

La saisie s’effectue ensuite dans **Professeurs → fiche → Paiements → Saisir un ancien solde**, selon le [guide administrateur](docs/GUIDE_ADMIN.md). Aucun montant d’exemple n’est inséré automatiquement en production.

## Ajouter un compte secrétaire avec tous les droits

Un compte supplémentaire utilise déjà le même mécanisme de connexion et les mêmes autorisations que le premier administrateur. Aucune migration ni changement de rôle n’est nécessaire. L’outil ci-dessous ajoute uniquement le compte et un audit de création ; il n’exécute aucun seed et ne modifie aucun compte, paiement, réservation, salle ou paramètre existant. Il refuse un identifiant déjà utilisé, même par un compte désactivé, sans en remplacer le mot de passe.

Après publication de ces fichiers dans Git, exécuter sur le VPS déjà installé en mode HTTP :

```bash
(
  set -euo pipefail
  cd /opt/successway
  git pull --ff-only
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml build migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml --profile tools run --rm --no-deps admin \
    node node_modules/tsx/dist/cli.mjs scripts/docker/create-admin.ts \
    --identifier secretaire --display-name "Secrétaire"
)
```

Le mot de passe est demandé deux fois avec saisie masquée : choisir entre 12 et 256 caractères. Ne pas l’ajouter à la commande, à un fichier Git, à une variable exportée ou à `.env.production`. L’identifiant `secretaire` peut être remplacé par un identifiant personnel. Le nom affiché peut aussi être personnalisé. Le compte conserve tous les droits opérationnels existants et le libellé « Administrateur ». La nouvelle Gestion financière privée exige une autorisation propriétaire distincte et n’est jamais accordée par cette création de compte. Pour une installation HTTPS, retirer uniquement `-f docker-compose.http.yml` des commandes.

Cette opération reconstruit seulement l’image d’outillage partagée par `migrate` et `admin`. La commande `build migrate` construit l’image sans exécuter les migrations ; `run --no-deps` démarre l’outil ponctuel, sans redémarrer l’application ou la base. Conserver les mêmes secrets et volumes. L’outil d’initialisation du premier administrateur reste séparé : il ne peut pas ajouter ce compte lorsqu’un administrateur existe déjà.

Si le terminal Docker n’est pas interactif, utiliser cette variante après construction de l’image. Le mot de passe reste dans une variable Bash non exportée et passe exclusivement sur stdin :

```bash
(
  set +x
  set -euo pipefail
  cd /opt/successway
  IFS= read -r -s -p 'Mot de passe du compte secretaire : ' secretary_password
  printf '\n'
  IFS= read -r -s -p 'Confirmez le mot de passe : ' secretary_confirmation
  printf '\n'
  if [[ "$secretary_password" != "$secretary_confirmation" ]]; then
    printf 'Les deux mots de passe ne correspondent pas. Aucun compte créé.\n' >&2
    exit 1
  fi
  printf '%s\n' "$secretary_password" | docker compose --env-file .env.production -f docker-compose.prod.yml -f docker-compose.http.yml --profile tools run --rm --no-deps -T admin \
    node node_modules/tsx/dist/cli.mjs scripts/docker/create-admin.ts \
    --identifier secretaire --display-name "Secrétaire" --stdin
  unset secretary_password secretary_confirmation
)
```

La secrétaire se connecte ensuite sur la même application avec son propre identifiant. Les actions et encaissements enregistrés lui sont attribués. Un changement de mot de passe ou une déconnexion ne révoque que les sessions du compte concerné. Pour tester les deux comptes simultanément, utiliser deux profils ou deux navigateurs distincts.

## Premier administrateur — configuration HTTPS

L’outil `node scripts/docker/init-admin.mjs` vérifie d’abord si un administrateur existe déjà. Si c’est le cas, il termine sans demander de mot de passe et sans réinitialiser le compte ou les paramètres existants. Sur une base neuve, il utilise l’initialisation existante pour créer l’administrateur et les salles de référence, avec un mot de passe de 12 à 256 caractères.

Depuis un terminal interactif, l’outil demande deux saisies masquées du mot de passe. Sans terminal interactif, il accepte une seule ligne secrète sur l’entrée standard, avec une taille bornée. Il refuse un mot de passe fourni dans les arguments de commande. La variable transitoire requise par le seed est limitée au processus enfant ; elle n’est pas enregistrée dans le fichier de production.

Exécuter une fois, après la réussite du démarrage et des migrations :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml --profile tools run --rm --no-deps admin
```

Le mot de passe ne s’affiche pas pendant la saisie. Le résultat attendu sur une base neuve est la confirmation de création du compte et d’initialisation des données de référence. Une exécution ultérieure annonce qu’un administrateur existe et conserve les données. `--no-deps` évite de relancer les migrations pendant que l’application tourne : cette commande suppose donc que le démarrage précédent et ses migrations ont réussi et que PostgreSQL fonctionne encore.

Si le terminal Docker ne permet pas la saisie interactive, cette variante Bash transmet le secret par stdin sans argument ni fichier temporaire. La valeur reste dans une variable non exportée du sous-shell et disparaît à sa sortie :

```bash
(
  set +x
  set -euo pipefail
  cd /opt/successway
  IFS= read -r -s -p 'Nouveau mot de passe administrateur : ' production_admin_password
  printf '\n'
  printf '%s\n' "$production_admin_password" | docker compose --env-file .env.production -f docker-compose.prod.yml --profile tools run --rm --no-deps -T admin
  unset production_admin_password
)
```

Cette variante stdin ne demande pas de confirmation ; utiliser de préférence le terminal interactif à deux saisies. Aucun mot de passe ne doit être ajouté après `admin`, fourni avec `-e`, enregistré dans `.env.production` ou écrit dans une commande Git.

## Vérification de l’étape — configuration HTTPS

Le contrôle attendu est la disponibilité des conteneurs, l’application des migrations, l’initialisation d’un administrateur sur une base neuve et la réponse du contrôle de santé local. Un code HTTP 200 sur ce contrôle ne prouve ni l’accès HTTPS public, ni la configuration d’Apache, ni le fonctionnement d’une sauvegarde.

```bash
cd /opt/successway
curl --fail --silent --show-error http://127.0.0.1:3000/api/health
docker compose --env-file .env.production -f docker-compose.prod.yml ps -a
docker compose --env-file .env.production -f docker-compose.prod.yml port app 3000
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=100 app migrate db
```

Le contrôle HTTP doit répondre `200` avec `{"status":"ok"}`. La commande `port` doit indiquer `127.0.0.1:3000` ; aucun port PostgreSQL ne doit apparaître publié dans `ps`. `app` et `db` doivent être sains et `migrate` terminé sans erreur. Les journaux Docker ont une rotation de trois fichiers de 10 Mo par conteneur. Ne pas joindre de fichier d’environnement, de rendu Compose complet ou d’inspection des variables aux extraits de journaux partagés.

`GET /api/health` vérifie la connexion, la présence de migrations terminées, l’absence de migration inachevée, les tables requises et le fuseau `Africa/Tunis`. En cas d’échec, il répond `503` avec une erreur générique, sans détail de connexion. Il n’exige pas d’authentification, ne modifie aucune donnée et envoie `Cache-Control: no-store`. Le contrôle Docker utilise cet endpoint avec Node.js ; `curl` n’est nécessaire que pour la vérification depuis l’hôte.

Ce contrôle ne compare pas la liste des migrations du dépôt à celle de la base et n’exige pas la présence d’un compte administrateur. La réussite du service `migrate` et l’initialisation du compte restent donc deux vérifications distinctes obligatoires.

Dans cette configuration par défaut, l’authentification conserve l’origine HTTPS canonique et des cookies sécurisés. Le formulaire de connexion sur le domaine public attend le reverse proxy et TLS. Pour l’option d’accès direct par IP, utiliser ensemble l’origine HTTP, son autorisation explicite et le fichier Compose supplémentaire, comme décrit au début du guide.

## Arrêt, maintenance et conservation des données — configuration HTTPS

Pour arrêter seulement l’application, ou arrêter les services sans retirer leur volume :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml stop app
```

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml stop
```

Après un simple arrêt, le redémarrage normal garde le contrôle des migrations :

```bash
cd /opt/successway
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait app
```

Un arrêt de l’application et de PostgreSQL n’exige pas de supprimer leur volume. Conserver le nom du projet Compose et celui du volume lors des mises à jour ; un changement peut faire apparaître une base vide différente de la base existante.

Ne pas lancer `docker compose down --volumes`, `docker volume prune`, `prisma migrate reset` ou une réinitialisation forcée sur ce projet. Ne pas copier `.env.test` vers le serveur et ne pas exécuter les suites d’intégration contre la base de production : leur préparation utilise une base jetable et efface ses fixtures.

Une mise à jour doit construire la nouvelle image, arrêter l’ancienne application avant les migrations, appliquer celles-ci puis redémarrer l’application uniquement après leur réussite. En cas d’échec d’une migration, conserver l’application arrêtée et examiner l’erreur sans supprimer les données ni marquer arbitrairement la migration comme appliquée.

## Mise à jour du dépôt et des conteneurs — configuration HTTPS

Pour la correction de la dette et les migrations financières, utiliser **la procédure complète « Gestion financière privée — migration et déploiement manuel » ci-dessus**, avec sauvegarde fraîche, copie hors VPS, restauration isolée et comparaisons. Le raccourci générique de cette section ne remplace pas ces contrôles.

Prévoir une fenêtre de maintenance et disposer d’une sauvegarde exploitable avant une mise à jour comportant des migrations sur des données réelles. Le bloc suivant conserve une référence à l’ancienne image, construit la nouvelle pendant que l’ancienne tourne encore, puis arrête l’application avant toute migration. Son sous-shell s’arrête à la première erreur.

```bash
(
  set -euo pipefail
  cd /opt/successway
  previous_commit="$(git rev-parse HEAD)"
  previous_app_image="$(docker compose --env-file .env.production -f docker-compose.prod.yml images -q app)"
  test -n "$previous_app_image"
  previous_app_tag="successway-app:avant-$(date -u +%Y%m%dT%H%M%SZ)"
  docker image tag "$previous_app_image" "$previous_app_tag"
  printf 'Version précédente : %s\nImage conservée : %s\n' "$previous_commit" "$previous_app_tag"

  git pull --ff-only
  docker compose --env-file .env.production -f docker-compose.prod.yml config --quiet
  docker compose --env-file .env.production -f docker-compose.prod.yml build app migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait db
  docker compose --env-file .env.production -f docker-compose.prod.yml stop app
  docker compose --env-file .env.production -f docker-compose.prod.yml up --no-deps --force-recreate --exit-code-from migrate migrate
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --wait app
  curl --fail --silent --show-error http://127.0.0.1:3000/api/health
  docker compose --env-file .env.production -f docker-compose.prod.yml ps -a
)
```

Conserver les identifiants de version et d’image affichés. Le tag `production` est mutable et ne suffit pas, seul, à préserver la version précédente. La recréation explicite du service `migrate` évite de se fier au succès d’un ancien conteneur de migration. Si cette étape échoue, le sous-shell n’exécute pas le redémarrage de l’application.

Cette procédure conserve PostgreSQL 17 et le volume existant. Un changement de version majeure PostgreSQL ou une reprise de base demande une procédure distincte ; ne pas l’effectuer en modifiant simplement le tag de l’image.

Conserver l’identifiant de la version précédente. Un retour à une ancienne image n’est possible que si elle reste compatible avec le schéma désormais présent ; ce guide ne fournit aucune migration descendante automatique et n’autorise aucune restauration qui supprimerait des écritures réelles.
