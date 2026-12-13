# Skull King - Comptage des points

Application pour comptabiliser les points du jeu de société Skull King, pensée pour être utilisée
sur un smartphone (un seul appareil partagé pendant la partie).

- Frontend : HTML/CSS/JS pur (aucun build), installable comme PWA
- Stockage : Firebase Firestore
- Hébergement prévu : GitHub Pages

## 1. Créer le projet Firebase

1. Aller sur https://console.firebase.google.com/ et créer un nouveau projet (Google Analytics non nécessaire).
2. Dans le projet : **Créer une base de données Firestore** (mode production).
3. Aller dans **Paramètres du projet > Vos applications > Ajouter une application Web** (icône `</>`).
4. Copier la configuration fournie (`apiKey`, `authDomain`, `projectId`, etc.) et la coller dans
   [`js/firebase-config.js`](js/firebase-config.js) à la place des valeurs `REMPLACE_MOI`.

## 2. Règles de sécurité Firestore

L'application n'utilise pas de compte. Les parties sont rangées sous un **code d'équipage**
(`crews/{code}/games`), généré au premier lancement : seuls les appareils qui connaissent ce code
peuvent lire ou modifier ses parties. Le code fait 16 caractères tirés au hasard (80 bits), il ne
peut donc pas être deviné, et les règles interdisent de lister les équipages existants.

Les règles se trouvent dans [`firestore.rules`](firestore.rules). Copier son contenu dans
**Firestore Database > Règles**, puis **Publier**. En plus du code d'équipage, elles valident le format
des parties : champs autorisés, 2 à 8 joueurs, 1 à 10 manches, avatars limités aux icônes de la galerie
ou à une photo en base64 de 100 000 caractères au plus.

> Sans le code, les parties de l'équipage sont inaccessibles : le noter en lieu sûr.

### Mémorisation du code d'équipage

Le code est conservé dans le stockage local du navigateur (`localStorage`). Ce stockage peut être perdu
selon le navigateur et l'usage :

| Situation | Comportement |
|---|---|
| Application installée sur l'écran d'accueil (iPhone, Android) | Code conservé tant que l'application reste installée. |
| Safari sur iPhone/iPad/Mac, site non installé | Safari efface les données d'un site non visité depuis 7 jours. |
| iPhone : Safari **et** application installée | Stockages séparés : le code saisi dans l'un n'existe pas dans l'autre. |
| Chrome, Edge, Firefox (ordinateur, Android) | Code conservé, sauf effacement des données de navigation. |
| Navigation privée (tous navigateurs) | Tout est effacé à la fermeture de la fenêtre. |

Aucun stockage du navigateur n'échappe à ces règles (un cookie posé par la page est soumis au même
plafond de 7 jours dans Safari). L'application propose donc un **lien d'équipage**
(`…/Skull_King/#equipage=XXXX-XXXX-XXXX-XXXX`, bouton « Partager le lien » sur l'accueil) :

- l'ouvrir rejoint l'équipage automatiquement, sur n'importe quel appareil et navigateur ;
- le coller dans le champ « Code ou lien d'équipage » fonctionne aussi, notamment dans l'application
  installée sur iPhone (les liens s'y ouvrent dans Safari, pas dans l'application) ;
- le code est placé après `#` : le navigateur ne l'envoie jamais au serveur, et l'application le retire
  de la barre d'adresse dès qu'il est enregistré.

Le garder en favori ou dans une conversation familiale suffit pour ne jamais perdre l'équipage.
L'application demande aussi au navigateur un stockage persistant (`navigator.storage.persist()`), qui
évite l'effacement faute de place, mais pas la règle des 7 jours de Safari.

Côté application, chaque partie lue est en plus reconstruite champ par champ avant affichage
([`js/game-data.js`](js/game-data.js)) : nombres convertis, identifiants vérifiés, champs inconnus
écartés. Une partie au format invalide est ignorée plutôt qu'affichée.

> Les parties créées avant l'introduction des équipages (collection `games`) ont été migrées en
> décembre 2026 ; cette collection n'est plus accessible.

## 3. Tester en local

Les modules JS (`type="module"`) et le service worker nécessitent d'être servis en HTTP (pas `file://`).

```bash
# depuis le dossier du projet
python -m http.server 8000
```

Puis ouvrir `http://localhost:8000` dans un navigateur.

Pour tester depuis un smartphone sur le même réseau Wi-Fi que l'ordinateur : récupérer l'IP locale de
l'ordinateur (`ipconfig` sous Windows, chercher "Adresse IPv4"), puis ouvrir sur le téléphone
`http://<IP-ORDINATEUR>:8000`.

Note : l'installation PWA complète ("Ajouter à l'écran d'accueil") nécessite HTTPS, donc à tester
plutôt une fois déployé sur GitHub Pages (voir ci-dessous). `localhost` fonctionne aussi pour ça sur
l'ordinateur.

### Tests automatisés

Le calcul des scores (`js/scoring.js`), la validation des parties lues (`js/game-data.js`) et des
avatars (`js/avatar.js`), les codes d'équipage (`js/crew.js`) et les joueurs habituels (`js/players.js`)
sont couverts par des tests unitaires, sans dépendance à installer (Node.js 22
ou plus récent). Un test vérifie aussi que `firestore.rules` reste aligné avec le code (icônes, taille
des photos, format du code) :

```bash
node --test
```

### Tests des règles Firestore (émulateur)

Les règles de [`firestore.rules`](firestore.rules) sont aussi testées en conditions réelles, dans
l'émulateur Firestore : accès par code d'équipage, parties piégées refusées, champs figés après la
création, partie la plus lourde possible (8 joueurs avec photo, 10 manches). Prérequis : un JDK 21 ou
plus récent (variable `JAVA_HOME` ou `java` dans le `PATH`), puis une seule fois `npm install` pour les
outils de développement (`firebase-tools`, `@firebase/rules-unit-testing`). L'application publiée, elle,
n'a toujours aucune dépendance.

```bash
npm install          # une seule fois
npm run test:rules   # démarre l'émulateur, exécute tests/emulator/, puis l'arrête
```

Après toute modification de `firestore.rules`, lancer ces tests **avant** de publier les règles dans la
console Firebase.

### Tests de bout en bout (Chrome + émulateur)

Ces tests pilotent l'application dans le vrai Chrome installé sur le poste (Playwright), branchée sur
l'émulateur Firestore, et vérifient directement dans l'émulateur ce qui a été enregistré :

- partie et manches enregistrées sur le serveur ;
- manche jouée **hors ligne**, conservée après fermeture et relance de l'application, puis envoyée au
  retour du réseau ;
- envoi refusé par le serveur : bandeau d'erreur maintenu même après un envoi réussi ;
- partie rouverte : version du serveur (modifiée depuis un autre appareil) ;
- écrans immédiats avec un réseau qui traîne ;
- lien d'équipage (ouverture, partage, collage) ;
- nom piégé avec « Rejouer », nom trop long refusé avant la création.

```bash
npm run test:e2e     # démarre l'émulateur, exécute tests/e2e/, puis l'arrête
```

Prérequis : ceux des tests des règles, plus Google Chrome (`CHROME_PATH` permet d'indiquer un autre
exécutable) et un accès Internet (le SDK Firebase est chargé depuis le CDN de Google). L'application est
ouverte sur `127.0.0.1` avec `?emulator=PORT` : ce paramètre, sans effet ailleurs que sur `localhost`, la
branche sur l'émulateur et un projet de démonstration. Toute requête vers la vraie base fait échouer les
tests.

**Avant chaque mise en ligne :** `npm test`, puis `npm run test:rules` et `npm run test:e2e`.

## 4. Déployer sur GitHub Pages

1. Pousser ce dépôt sur GitHub (`git push`).
2. Dans le dépôt GitHub : **Settings > Pages**.
3. Source : **Deploy from a branch**, branche `main`, dossier `/ (root)`.
4. L'application sera accessible à `https://<utilisateur>.github.io/<nom-du-repo>/`.

## 5. Installer sur smartphone

Ouvrir l'URL GitHub Pages sur le téléphone, puis :
- **Android (Chrome)** : menu ⋮ > "Ajouter à l'écran d'accueil" / une bannière d'installation peut
  apparaître automatiquement.
- **iOS (Safari)** : bouton Partager > "Sur l'écran d'accueil".

L'app s'ouvre alors en plein écran comme une app native.

### Sans réseau

Une partie peut se jouer entièrement sans connexion, une fois l'application ouverte au moins une fois
en ligne :

- le service worker met en cache l'application et le SDK Firebase, qui permettent de la démarrer ;
- les parties sont conservées dans le cache local de Firestore (IndexedDB) : l'accueil, l'historique et
  les statistiques s'affichent d'abord depuis ce cache, puis se mettent à jour quand le serveur répond ;
- chaque partie créée ou manche validée est enregistrée immédiatement sur le téléphone, puis envoyée au
  serveur dès que le réseau revient, même si l'application a été fermée entre-temps. Un bandeau
  « Enregistré sur ce téléphone » le signale tant que l'envoi n'a pas eu lieu.

Les parties jouées hors ligne n'apparaissent sur les autres appareils qu'après cet envoi.

Si le stockage local du navigateur est indisponible (navigation privée, stockage plein ou bloqué),
l'application le détecte au démarrage et fonctionne sans cache local : le bandeau indique alors « En
attente d'envoi au serveur : garde l'application ouverte », car un envoi en attente serait perdu à la
fermeture.

### Mises à jour

Chaque version est installée en bloc par le service worker (fichiers listés dans `sw.js`, cache nommé
`CACHE_NAME`) : l'application ne mélange jamais des fichiers de deux versions. Quand une nouvelle version
est publiée, un bandeau « Une nouvelle version est disponible » propose de recharger ; elle n'est jamais
appliquée d'office, pour ne pas interrompre une saisie.

**À chaque modification d'un fichier mis en cache**, changer `CACHE_NAME` dans `sw.js`, puis enregistrer
l'empreinte de la nouvelle version :

```bash
npm run cache:fingerprint
```

Un oubli ferait rester les applications installées sur l'ancienne version, sans bandeau de mise à jour.
Le test `tests/cache-version.test.mjs` (lancé par `node --test`) le détecte : il compare l'empreinte des
fichiers mis en cache à celle enregistrée dans `tests/cache-fingerprint.json`. La commande refuse
d'enregistrer une nouvelle empreinte tant que `CACHE_NAME` n'a pas changé.

Modifier `sw.js` lui-même (même un commentaire) déclenche aussi l'installation d'un nouveau service
worker sur les appareils : ne le faire qu'avec un changement de `CACHE_NAME`.

## Règles de score implémentées

- Annonce = 0 réussie : `+10 × numéro de manche` (valeur configurable)
- Annonce = 0 ratée : `-10 × numéro de manche`
- Annonce ≠ 0 réussie : `+20 × plis annoncés`
- Annonce ≠ 0 ratée : `-10 × écart entre annonce et plis réalisés`
- Bonus (activables/désactivables et paramétrables avant chaque partie, dans "Règles de score") :
  Skull King capture un Pirate (+30/pirate), Pirate capture une Sirène (+20/sirène), Sirène capture le
  Skull King (+40), carte "14" bonus couleur (+10) et noire/Jolly Roger (+20)

Ces valeurs par défaut correspondent aux règles officielles du livret ; elles sont éditables en début
de partie pour s'adapter à une variante ou une édition différente.

**Mode simplifié des bonus** : en alternative à la liste détaillée ci-dessus, un réglage ("Mode de
saisie des bonus" dans la configuration de partie) permet de saisir un simple ajustement de score par
pas de 5 (+/-) pour chaque joueur à chaque manche, sans détail par type de bonus. Ce réglage est fixé
pour toute la durée de la partie.

### Règles avancées (Léviathans et cartes Butin)

Ces cartes sont retirées du jeu de base par défaut (voir la mise en place, p.4 du livret) et ne sont
utilisées que si votre groupe joue avec les règles avancées :

- **Kraken / Baleine blanche** : annulent entièrement un pli (personne ne le remporte). Si la case
  "Autoriser les plis annulés" est cochée en configuration, un champ "Plis annulés" apparaît lors de la
  saisie de chaque manche ; la validation attend alors `plis remportés + plis annulés = numéro de manche`
  au lieu de `plis remportés = numéro de manche`.
- **Cartes Butin** : alliance entre le joueur qui la joue et celui qui remporte le pli — si les deux
  ont misé juste ce tour, chacun gagne un bonus (+20 par défaut, configurable comme les autres bonus).

### Extension officielle

Bonus de l'extension, activables/désactivables et paramétrables comme les autres ("Règles de score",
section "Bonus extension") :

- **Carte 7** remportée avec annonce réussie ce tour : -5 points (malus)
- **Carte 8** remportée avec annonce réussie ce tour : +5 points
- **Casier de Davy Jones** : +20 points par Léviathan détruit (Kraken/Baleine blanche/Raie tachetée)
- **Second** capturé par le Skull King ou une Sirène : +30 points

Les bonus carte 7/8 ne sont ajoutés au score que si l'annonce du joueur est respectée ce tour-là ;
l'application le vérifie automatiquement (pas besoin de laisser le compteur à 0 soi-même). Les autres
cartes de l'extension (0/14, 15 joker, Raie tachetée, Dernière salve, Supplice de la planche, nouvelle
carte Pirate Mary Throne) changent uniquement le déroulement d'un pli et n'ont pas d'impact sur le calcul
des points.

## Fonctionnalités complémentaires

- **Correction d'une manche passée** : dans le tableau des scores (en cours de partie ou une fois la
  partie terminée), touche une ligne de manche pour rouvrir sa saisie, la corriger et recalculer les
  totaux automatiquement.
- **Suppression d'une partie** : dans l'historique, un bouton 🗑 par partie permet de la supprimer
  définitivement (avec confirmation).
- **Liste des parties en cours** : l'écran d'accueil affiche **toutes** les parties non terminées (et
  pas seulement la plus récente), chacune avec ses joueurs et sa manche actuelle. Touche une partie pour
  la reprendre, ou son bouton 🗑 pour l'abandonner définitivement (avec confirmation).
- **Donneur et ordre d'annonce** : à chaque manche, le donneur (qui tourne automatiquement selon l'ordre
  des joueurs défini à la création de la partie) est indiqué, ainsi que l'ordre d'annonce de chaque
  joueur.
- **Compteur de plis en direct** : pendant la saisie d'une manche, un compteur affiche le total des plis
  remportés (+ plis annulés) saisis jusqu'ici par rapport au numéro de la manche, pour repérer une
  erreur avant de valider.
- **Statistiques par joueur** : un écran "Statistiques", accessible depuis l'accueil, regroupe les
  parties terminées par nom de joueur (parties jouées, victoires et taux de victoire, score moyen,
  meilleure et pire manche). Le regroupement se fait par nom exact, faute d'identité de joueur
  persistante entre les parties.
- **Partage du résultat** : en fin de partie, un bouton "Partager le résultat" génère un résumé texte du
  classement, via l'API Web Share si disponible (sinon copie dans le presse-papiers).
- **Rejouer** : en fin de partie, le bouton "Rejouer avec les mêmes joueurs" ouvre la création de partie
  pré-remplie avec les mêmes joueurs, avatars, nombre de manches et règles, modifiables avant de lancer.
- **Joueurs habituels** : à la création d'une partie, les joueurs de l'historique de l'équipage sont
  proposés sous forme de pastilles (les plus fréquents en premier, avec leur dernier avatar). Toucher
  une pastille ajoute le joueur, la retoucher le retire. Les noms sont rapprochés sans tenir compte des
  majuscules ni des espaces autour.

## Limites connues (v1)

- Pas de synchronisation multi-appareils : un seul téléphone sert de "marqueur de points" pendant la
  partie (choix assumé, voir plan d'implémentation).
- La cohérence entre joueurs est vérifiée au niveau du **total par bonus sur la manche** (ex: impossible
  que deux joueurs déclarent chacun avoir capturé le Skull King le même tour, puisque le total ne peut
  pas dépasser 1 pour ce bonus). En revanche, l'application ne sait pas *laquelle* des cartes physiques a
  été capturée par qui exactement : elle fait confiance à la répartition saisie par les joueurs tant que
  le total reste cohérent avec le nombre de cartes en jeu.
