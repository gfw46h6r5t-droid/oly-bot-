# Ultimate Economy Bot

Bot Discord tout-en-un (un seul bot, un seul token). Ce dépôt contient actuellement :

- **Étape 1 — Fondations** : base SQLite + migrations, réglages par serveur, chargeur de commandes, sécurité, sauvegardes, planificateur, prêt pour Railway.
- **Étape 2 — Économie** : portefeuille, banque, virements, récompenses, métiers, entreprises, prêts, faillite, boutique, inflation, classements, profil, administration.
- **Étape 3a — Bourse et crypto** : 6 actions et 4 cryptos fictives par défaut, cours simulés toutes les 5 min, ordres limites, dividendes, événements de marché, graphiques, administration.

- **Étape 3b — Casino** : `/casino` — pile ou face, dés, roulette, machines à sous (jackpot communautaire 💎), courses de chevaux, coffres mystères, blackjack, vidéo poker, crash (boutons interactifs), loterie à tirage automatique, stats, historique, classement ; limites de mise/pertes sur 24 h, blocage si prêt en cours, aléa sécurisé, parties interrompues remboursées au redémarrage ; `/admin-casino`.
- **Étape 4 — Immobilier et patrimoine** : `/property` — catalogue de 14 biens (appartements, maisons, boutiques, voitures), achat avec taxe, revente avec frais, loyers journaliers à collecter (plafonnés), valeurs qui évoluent chaque jour (tendance + volatilité, voitures qui se déprécient), graphique, patrimoine total (`/property networth`) et classement des fortunes ; biens saisissables en cas de prêt impayé ; `/admin-property`.
- **Étape 5 — Modération et AutoMod** : `/ban` `/kick` `/timeout` `/untimeout` `/warn` `/unwarn` `/warnings` `/clear` `/purge` `/lock` `/unlock` `/slowmode` `/nickname` `/role` (hiérarchie des rôles vérifiée, dossier de sanctions, sanctions automatiques par seuil d'avertissements, bannissements temporaires) ; AutoMod configurable règle par règle avec `/automod` (insultes, mots interdits, spam, flood, liens suspects, invitations, mentions, répétitions, publicité, caractères abusifs ; actions signaler / supprimer / avertir / sourdine / bannir) ; protections anti-raid, comptes récents et anti-suppression de salons/rôles.
- **Bienvenue et départ** : `/welcome` — messages personnalisables à l'arrivée et au départ des membres (salon, texte avec variables `{user}` `{username}` `{server}` `{count}` `{date}` `{joined}`, cadre ou texte simple, titre, image, message privé de bienvenue, aperçu). Désactivés par défaut ; pas de bienvenue pendant un raid.

- **Tickets et signalements** : `/ticket panel` publie un panneau (boutons ou menu) ; formulaire sujet/détails, salon privé (membre + support), prise en charge, ajout/retrait de membres, fermeture avec raison, transcription HTML (salon de logs + message privé), réouverture, suppression. Catégories personnalisables (`/ticket category-add`, rôle et message d'accueil dédiés). Réglages : `/ticket config` (catégorie Discord, logs, signalements, maximum par membre) et `/ticket support` (rôles de support). `/report` signale un membre ou un message (boutons Résolu/Classer pour l'équipe).

- **Chat « Oly »** : quand quelqu'un écrit « oly » (ou mentionne le bot / répond à l'un de ses messages), le bot répond avec une vraie réponse générée par IA, adaptée au message et à la discussion récente (insultes comprises : répartie, sans dérapage). Nécessite la variable Railway `ANTHROPIC_API_KEY` (facultative : `ANTHROPIC_MODEL`). Réglages : `/oly` (salons, personnalité, mot déclencheur, délai, activation).

- **Niveaux** : XP en écrivant (15–25 par message, une fois par minute, messages trop courts ignorés), courbe progressive jusqu'au niveau 200, `/rank` (barre de progression, rang, prochaine récompense), `/levels top` et `/levels rewards`. Récompenses de rôles cumulées ou remplacées, argent offert à chaque niveau (facultatif), bonus d'XP par rôle ou salon (malus possible), double XP global, salons/rôles sans XP, annonces (salon du message, salon dédié, MP ou aucune). Administration : `/admin-levels`.

- **Panneau de configuration** : `/panel` (administrateurs) — activer/couper chaque module d'un clic, ouvrir une section (Économie, Casino, Niveaux, Tickets, AutoMod…) et modifier n'importe quel réglage : interrupteurs oui/non, listes de choix, sélecteurs de salons et de rôles, formulaires préremplis pour les nombres et les textes. Tout est validé avant enregistrement.

- **Images** : résultats du casino (pile ou face, dés, roulette, machine à sous, courses, coffres, blackjack, vidéo poker, crash en direct), récompenses `/daily` `/weekly` `/monthly` et carte `/rank` générés en image (avatar, mise, gain, solde). Bibliothèque `@napi-rs/canvas`, polices Poppins et émojis inclus dans `assets/` ; si le rendu est impossible, le bot revient automatiquement à l'affichage texte. Activables séparément dans `/panel` (`casino.images`, `economy.rewardImages`, `levels.rankCard`).

- **Vol** : `/rob @membre` — 40 % de chances de voler 10 à 30 % de son argent liquide (la banque est protégée) ; sinon le voleur est pris et paie une amende (15 % de sa fortune, 250 minimum) reversée à la victime. Délai de 2 h entre deux tentatives, victime protégée 1 h après un vol. Tout est réglable dans `/panel` → Économie.

- **Statistiques** (style Statbot) : suivi des messages par membre et par salon, du temps passé en vocal (salon AFK exclu), des émojis, des arrivées et départs. `/stats user` (carte d'un membre : rangs, messages et vocal sur 1/7/14 jours, salons et émojis favoris, jours actifs, graphique), `/stats server` (vue d'ensemble), `/stats top` (classements membres / salons / émojis), `/stats economy` (argent en circulation, transactions, capitalisation et volumes bourse/crypto, casino) et `/stats community` (membres, tickets, signalements, sanctions). Raccourcis par message : `s?t` (classements du serveur), `s?u` (sa propre carte), `s?u @membre`, avec une période facultative (`s?t 7`). Menu et boutons pour changer de vue et de période (7, 14, 30 jours). Réglages dans `/panel` → Statistiques (salons ignorés, vocal, images).

- **Profil complet** : `/profile [membre] [section]` — carte en image avec avatar, titre, métier, fortune totale et classement, liquide, banque, actions, crypto, immobilier, véhicules, entreprises, dette, niveau et XP, répartition de la fortune et évolution de l'argent sur 30 jours. Menu : portefeuille (positions et plus-values), patrimoine (biens, loyers, entreprises, objets), historique financier (dernières transactions).

- **Installation du serveur** : `/setup` (thèmes Communauté, Gaming, Économie et casino, RP, combinables ; on touche un salon ou un rôle pour l’enlever de la liste) crée catégories, salons, rôles du staff et de niveau, puis branche bienvenue, départs, niveaux, tickets, signalements et logs. Rien n’est créé avant « Tout créer » ; rien n'est supprimé ; relancer complète ce qui manque. Modèles dans `src/setup/templates.js`. `/channel create|category|rename|delete` gère les salons un par un, aussi en le demandant à Oly (« oly crée un salon memes »).
- **Accès des nouveaux** : `/access setup` — à l'arrivée, un membre ne voit que le salon du règlement (bouton « J'accepte ») et celui des rôles (un bouton par rôle : plusieurs possibles, un clic pour prendre, un autre pour enlever) ; les autres salons s'ouvrent dès le règlement accepté et le premier rôle pris. Salons, rôles et messages existants réutilisés, sinon créés. Principe : `@everyone` perd « Voir les salons », le rôle ✅ Membre l'obtient ; les membres déjà là le reçoivent avant la fermeture. Les rôles qui donnent des droits de staff sont refusés. `/access role-add|role-remove` change la liste, `/access status` montre l'état, `/access off` rouvre tout. Nécessite « Server Members Intent ».
- **Invitations et bump** : le bot sait qui a invité chaque nouveau membre (permission « Gérer le serveur » nécessaire). Une invitation est validée quand le membre reste 24 h et que son compte a plus de 7 jours ; l'inviteur gagne 500 pièces et débloque des rôles à paliers (`/invites reward-add`). `/invites info|top|who|rewards|bumps`, classement « Top invitations » dans `/stats`, variables `{inviter}` et `{invites}` dans le message de bienvenue. Bump Disboard détecté automatiquement : récompense pour celui qui bump et rappel toutes les 2 h dans le salon (rôle à mentionner réglable). Réglages : `/panel` → Invitations et bump. `/promo setup #salon` met tout en place en une fois (lien permanent, rôles Recruteur / Ambassadeur / Légende du recrutement, rôle Bumpeur avec bouton d'inscription, `{inviter}` dans la bienvenue, annonce épinglée) ; classement des meilleurs inviteurs publié chaque dimanche à 18 h avec un prix pour le premier ; `/promo link` affiche le lien permanent.

- **Commandes par message** : demander une action à Oly en langage courant (« oly mute @Lucas 5 min », « oly ajoute l'article Épée à 5000 sur la boutique », « oly montre mon solde »). L'IA choisit la commande ; le bot contrôle ensuite les droits de l'auteur, la cible et les valeurs, puis exécute la vraie commande slash (mêmes vérifications, même hiérarchie de rôles). Confirmation par bouton pour les actions sensibles et dès que la cible n'est pas nommée dans le message. Les ordres du staff sont inscrits au journal. À couper avec `/oly commands`. Non disponibles par message : `/panel`, `/report`.

Prochaines étapes : tableau de bord web (OAuth2 Discord) → panel admin + dashboard web.

## Commandes disponibles

| Commande | Rôle |
|---|---|
| `/balance` `/profile` `/inventory` | Solde, fiche personnelle, objets |
| `/deposit` `/withdraw` `/transfer` | Banque et virements (montants : `500`, `1,5k`, `2m`, `50%`, `tout`) |
| `/daily` `/weekly` `/monthly` | Récompenses (série quotidienne avec bonus) |
| `/work` `/job list\|apply\|quit\|info` | Métiers, salaires, promotions par nombre de missions |
| `/company create\|info\|list\|deposit\|withdraw\|hire\|fire\|salary\|leave\|dissolve` | Entreprises de joueurs, salaires automatiques |
| `/bank history\|info\|loan-take\|loan-repay\|loan-status\|bankruptcy` | Historique, prêts avec intérêts, saisie, faillite |
| `/shop list\|buy\|sell` | Boutique (stock, rôles à l'achat, inflation) |
| `/leaderboard` | Classement des fortunes + richesse du serveur |
| `/stocks list\|info\|chart\|buy\|sell\|order-buy\|order-sell\|orders\|order-cancel\|history\|top` | Bourse (frais, impact de prix, dividendes) |
| `/crypto …` (mêmes sous-commandes + `spend`, `events`) | Cryptos à 6 décimales, krachs et bull runs |
| `/portfolio` | Positions, plus-values latentes, ordres ouverts |
| `/admin-market …` | Créer entreprises/cryptos, IPO, cours, suspension, faillite, événements |
| `/help` | Aide (selon les modules activés) |
| `/admin …` | Réglages, argent, métiers, boutique, inflation, logs (administrateurs) |

Tout est configurable avec `/admin config-view` et `/admin config-set` (taxes, récompenses, intérêts, prêts, entreprises, inflation, modules…).

## 1. Créer le bot sur Discord

1. <https://discord.com/developers/applications> → **New Application**.
2. Onglet **Bot** → **Reset Token** → copie le token (secret !). Aucun intent privilégié n'est nécessaire pour l'instant.
3. Onglet **General Information** → copie l'**Application ID**.
4. Invitation : **OAuth2 → URL Generator** → scopes `bot` + `applications.commands` → permissions : *View Channels, Send Messages, Embed Links, Manage Roles* (pour les rôles de la boutique). Ouvre l'URL et ajoute le bot à ton serveur.
5. Dans les paramètres du serveur, place le rôle du bot **au-dessus** des rôles qu'il doit attribuer.

## 2. Hébergement 24 h/24 sur Railway

1. Mets le dossier sur un dépôt GitHub **privé** (ne publie jamais le token).
2. Sur <https://railway.com> : **New Project → Deploy from GitHub repo** → choisis le dépôt. Railway détecte le `Dockerfile`.
3. **Volume (obligatoire, sinon la base est effacée à chaque redéploiement)** : dans le projet, clic droit → *Volume* → connecte-le au service, chemin de montage `/data`.
   Le bot détecte automatiquement `RAILWAY_VOLUME_MOUNT_PATH` : base dans `/data/bot.sqlite`, sauvegardes dans `/data/backups`.
4. Onglet **Variables** du service : `DISCORD_TOKEN` et `DISCORD_CLIENT_ID`. (Optionnel : `DISCORD_DEV_GUILD_ID` pour tester sur un seul serveur, `BOT_OWNER_IDS`.)
5. **Settings → Deploy → Restart policy** : *Always* (ou *On failure*). Garde **une seule instance**.
6. Au démarrage, le bot applique les migrations, enregistre les commandes slash et affiche `Connecté en tant que …` dans les logs.
7. Sauvegardes : le bot copie la base toutes les 6 h (`BACKUP_INTERVAL_HOURS`) et avant chaque migration. Active aussi les **Backups** du volume dans Railway pour une copie hors du conteneur.

Les commandes globales peuvent mettre jusqu'à ~1 h à apparaître ; avec `DISCORD_DEV_GUILD_ID` c'est instantané.

## 3. Lancer en local (test)

```bash
# Node.js 22.13+ requis (24 recommandé)
npm install
cp .env.example .env      # puis remplis DISCORD_TOKEN et DISCORD_CLIENT_ID
npm start
```

Autres scripts : `npm test` (266 tests), `npm run migrate`, `npm run backup`, `npm run deploy`, `npm run schema`.

## Architecture

```
src/
  index.js            démarrage, arrêt propre (sauvegarde à l'arrêt)
  context.js          assemble les services (injection de dépendances, horloge testable)
  config/             env, valeurs par défaut, schéma des réglages, thème, données initiales
  database/           Database (transactions atomiques), pilote SQLite, migrations/sqlite/*.sql
  economy/            services : accounts, rewards, jobs, companies, loans, bankruptcy, shop, inflation…
  commands/<module>/  une commande slash par fichier (chargées automatiquement)
  events/             interactionCreate (permissions, anti-spam, verrou), ready
  systems/            settings, scheduler, backup, notifier, commandLoader
  utils/              montants, erreurs, embeds, confirmations, pagination, aléatoire sécurisé…
  bank/ stocks/ crypto/ casino/ moderation/ tickets/ admin/ levels/ dashboard/   (prévus aux étapes suivantes)
schema.sql            vue d'ensemble du schéma (générée)
tests/                tests unitaires et d'intégration
```

**Migration vers PostgreSQL** : tous les services passent par `Database` (API asynchrone `run/get/all/transaction`). Il faudra ajouter un pilote `drivers/postgres.js`, un dossier `migrations/postgres/` et traduire quelques fonctions SQL (`MIN(a,b)` → `LEAST`, `COLLATE NOCASE` → `citext`/`lower()`).

## Sécurité et fiabilité (ce qui est en place)

- **Atomicité** : chaque opération d'argent (virement, achat, prêt…) est une transaction SQL « tout ou rien ». Aucun solde ne peut être négatif (contrainte `CHECK` + vérification applicative).
- **Doubles transactions / concurrence** : écritures sérialisées, verrou par membre sur chaque commande, stock vérifié dans la transaction (testé avec des requêtes simultanées).
- **Anti-abus** : limite de 6 commandes / 10 s, limite de virements par 24 h, virements interdits pendant un prêt, plafonds de prêt, délai après faillite, confirmation avant les opérations importantes, entiers validés partout.
- **Permissions** : commandes `/admin` réservées aux administrateurs (ou rôles/ID configurés) ; vérification à l'exécution.
- **Secrets** : token uniquement via variables d'environnement, masqué dans les logs, `.env` ignoré par git.
- **Journalisation** : historique de chaque transaction par membre + journal d'audit des actions admin.
- **Aléatoire** : `crypto.randomInt` (aussi utilisé par le casino à l'étape suivante).

## Limites connues (à connaître)

- Impossible d'empêcher un joueur de créer des **comptes secondaires** pour cumuler les récompenses quotidiennes ; les limites de virement et le blocage pendant un prêt réduisent l'intérêt de la manœuvre.
- Les rôles liés à des objets saisis/revendus sont retirés au mieux (si le rôle du bot est assez haut).
- En cas d'arrêt prolongé, les intérêts quotidiens ne sont appliqués qu'une fois (pas de rattrapage).
- Les cours sont **simulés** (marche aléatoire avec rappel vers un prix d'équilibre) : ils ne sont pas liés aux vrais marchés. Chaque achat/vente a un impact sur le prix, et un aller-retour immédiat coûte des frais.
- Le « Trésor du serveur » accumule les taxes ; son utilisation (budget, événements) viendra avec le panel admin.


## Modération : permissions et intents

1. **Portail développeur Discord → ton application → Bot** : active **Server Members Intent** et **Message Content Intent**. Sans eux le bot démarre quand même (mode limité : pas d'AutoMod ni d'anti-raid) et le signale dans ses logs et dans `/automod status`.
2. **Permissions du bot** : réinvite-le avec ce lien (remplace `TON_CLIENT_ID` par la valeur de `DISCORD_CLIENT_ID`) :
   `https://discord.com/oauth2/authorize?client_id=TON_CLIENT_ID&scope=bot%20applications.commands&permissions=1099914669302`
   (expulser, bannir, gérer salons/rôles/pseudos/messages, mettre en sourdine, voir le journal d'audit).
3. **Rôle du bot** : dans *Paramètres du serveur → Rôles*, place le rôle du bot **au-dessus** des rôles qu'il doit pouvoir sanctionner.
4. `/automod log-channel` : salon où sont journalisées les sanctions.
