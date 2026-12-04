# Installer ta propre copie de mon-hitster

Ce guide t'aide à mettre en ligne **ta propre version** du jeu, avec ta propre bibliothèque de chansons.
Tu n'as pas besoin de savoir programmer, mais tu devras taper quelques commandes et copier-coller
des valeurs. Compte environ une heure la première fois.

À la fin, tu auras :
- le jeu en ligne à une adresse du style `https://ton-nom-hitster.web.app` ;
- ta bibliothèque de chansons, séparée de celle de la personne qui t'a partagé le jeu ;
- un compte administrateur pour gérer cette bibliothèque.

**C'est gratuit.** Le forfait gratuit de Firebase (Spark) suffit largement, et Firebase ne demande
pas de carte de crédit.

---

## Ce qu'il te faut

- Un **compte Google** (Gmail).
- Un **ordinateur** (Windows, Mac ou Linux). Une tablette ne suffit pas pour l'installation, mais
  elle servira très bien pour jouer ensuite.
- Le **code du jeu** : un dossier `mon-hitster` qui contient `public/`, `firebase.json`,
  `database.rules.json`, etc. On te le donne en fichier .zip, ou par GitHub.

---

## Étape 1 : Installer les outils (une seule fois)

### 1.1 Node.js
Firebase CLI, le programme qui met le jeu en ligne, a besoin de Node.js.
1. Va sur https://nodejs.org et télécharge la version **LTS**.
2. Installe-la en gardant les options par défaut.

### 1.2 Firebase CLI
1. Ouvre un terminal :
   - **Windows** : menu Démarrer → tape « PowerShell » → ouvre **Windows PowerShell** ;
   - **Mac** : ouvre l'application **Terminal**.
2. Tape cette commande, puis Entrée :
   ```
   npm install -g firebase-tools
   ```
3. Vérifie que ça a marché :
   ```
   firebase --version
   ```
   Un numéro de version doit s'afficher, par exemple `15.38.1`.

> **Windows : erreur « l'exécution de scripts est désactivée »** : tape
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, réponds `O` (Oui), puis recommence.

---

## Étape 2 : Créer ton projet Firebase

1. Va sur https://console.firebase.google.com et connecte-toi avec ton compte Google.
2. Clique sur **Créer un projet** (ou **Ajouter un projet**).
3. **Nom du projet** : choisis un nom, par exemple `julie-hitster`.
   - Sous le nom, Firebase affiche l'**identifiant du projet** (souvent le même nom, parfois suivi de
     chiffres). **Note-le** : il donnera l'adresse du jeu, `https://<identifiant>.web.app`.
4. Google Analytics : tu peux **le désactiver**, le jeu ne s'en sert pas.
5. Clique sur **Créer le projet**, attends la fin, puis **Continuer**.

### 2.1 Activer la connexion (Authentication)
1. Dans le menu de gauche : **Créer → Authentication** (ou **Compilation → Authentication**),
   puis **Commencer**.
2. Onglet **Mode de connexion** :
   - clique sur **Anonyme** → active-le → **Enregistrer**. C'est la connexion de tous les joueurs ;
   - clique sur **Ajouter un fournisseur** → **Google** → active-le, choisis ton adresse comme
     « adresse e-mail d'assistance » → **Enregistrer**. C'est la connexion de l'administratrice.

### 2.2 Créer la base de données (Realtime Database)
1. Dans le menu de gauche : **Realtime Database** → **Créer une base de données**.
2. **Emplacement** : prends celui qui est proposé (États-Unis), ou un autre, ça marche aussi.
3. **Règles de sécurité** : choisis **Démarrer en mode verrouillé**. Les vraies règles du jeu seront
   installées à l'étape 4.
4. Clique sur **Activer**.

> ⚠ Il s'agit bien de **Realtime Database**, pas de « Firestore Database ».

### 2.3 Enregistrer l'app Web et copier sa configuration
1. Clique sur la roue dentée ⚙ en haut à gauche → **Paramètres du projet**.
2. Dans l'onglet **Général**, descends jusqu'à **Vos applications** et clique sur l'icône **`</>`** (Web).
3. Donne un surnom, par exemple `hitster`. Ne coche **pas** « Firebase Hosting » ici. Clique sur
   **Enregistrer l'application**.
4. Firebase affiche un bloc de code qui contient `const firebaseConfig = { ... }`. **Garde cette page
   ouverte** : tu en as besoin à l'étape suivante. Tu pourras toujours la retrouver plus tard dans
   **Paramètres du projet → Général → Vos applications → Configuration**.

---

## Étape 3 : Brancher le code sur ton projet

Ouvre le dossier du jeu. Deux fichiers sont à modifier, avec le Bloc-notes, TextEdit ou VS Code.

### 3.1 `public/js/firebase-config.js`
Au début du fichier se trouve un bloc `const FIREBASE_CONFIG = { ... }` qui contient les valeurs du
projet d'origine. **Remplace chaque valeur entre guillemets** par celle de ton projet, copiée depuis
la page de l'étape 2.3 :

```js
const FIREBASE_CONFIG = {
  apiKey:            "AIza... (ta valeur)",
  authDomain:        "julie-hitster.firebaseapp.com",
  databaseURL:       "https://julie-hitster-default-rtdb.firebaseio.com",
  projectId:         "julie-hitster",
  storageBucket:     "julie-hitster.firebasestorage.app",
  messagingSenderId: "123456789012",
  appId:             "1:123456789012:web:abc123..."
};
```

> ⚠ **`databaseURL`** : si cette ligne manque dans ce que Firebase t'affiche, va dans
> **Realtime Database** : l'adresse est écrite en haut de l'onglet **Données**, par exemple
> `https://julie-hitster-default-rtdb.firebaseio.com`. Hors des États-Unis, elle se termine par
> `.firebasedatabase.app`. Copie-la telle quelle.

Ne change rien d'autre dans ce fichier.

### 3.2 `.firebaserc` (à la racine du dossier)
Ce fichier indique à Firebase CLI sur quel projet mettre le jeu en ligne. Remplace `mon-hitster` par
**ton identifiant de projet** :

```json
{
  "projects": {
    "default": "julie-hitster"
  }
}
```

> Ce fichier commence par un point : il peut être caché. Sur Windows, dans l'Explorateur, active
> **Affichage → Afficher → Éléments masqués**. Sur Mac, appuie sur **Cmd + Maj + .** dans le Finder.

### 3.3 (Facultatif) Le nom de l'app
Dans `public/manifest.json`, tu peux remplacer `"mon-hitster"` par le nom de ton choix, aux deux
endroits (`name` et `short_name`). C'est le nom qui s'affiche quand on installe le jeu sur l'écran
d'accueil d'une tablette.

---

## Étape 4 : Mettre le jeu en ligne

1. Dans le terminal, connecte-toi à Firebase (une seule fois) :
   ```
   firebase login
   ```
   Le navigateur s'ouvre : choisis ton compte Google et accepte.
2. Va dans le dossier du jeu. Remplace le chemin par le tien :
   ```
   cd C:\Users\Julie\Documents\mon-hitster
   ```
   Astuce : tape `cd ` (avec une espace), puis glisse le dossier dans la fenêtre du terminal et
   appuie sur Entrée.
3. Mets le jeu en ligne :
   ```
   firebase deploy
   ```
   Cette commande envoie le site (Hosting) **et** les règles de sécurité de la base (Database).
   À la fin, elle affiche `Hosting URL: https://julie-hitster.web.app`.

Ouvre cette adresse : le jeu doit s'afficher.

> **Erreur « Hosting site not found » ou « Firebase Hosting has not been set up »** : dans la console
> Firebase, ouvre **Hosting** dans le menu de gauche, clique sur **Commencer** et passe les étapes
> (rien à installer, c'est déjà fait), puis relance `firebase deploy`.

---

## Étape 5 : Devenir administratrice

Les joueurs n'ont besoin de rien, mais pour gérer la bibliothèque, ton compte Google doit être déclaré
**administrateur**.

1. Sur ton jeu (`https://julie-hitster.web.app`), à l'accueil, clique sur **🔑 Connexion admin** et
   choisis ton compte Google.
2. Le jeu affiche « Connecté : …, mais **pas administrateur** » avec **Ton identifiant**, une longue
   suite de lettres et de chiffres. **Copie-le**.
3. Dans la console Firebase → **Realtime Database** → onglet **Données** :
   1. survole la ligne du haut (l'adresse de la base) et clique sur le **+** ;
   2. **Clé** : `admins`, et laisse la valeur vide. Clique sur le **+** à côté pour ajouter un enfant ;
   3. dans l'enfant, **Clé** : colle ton identifiant ; **Valeur** : `true` ;
   4. clique sur **Ajouter**.

   Tu dois obtenir :
   ```
   admins
     └─ AbC123xYz...  :  true
   ```
   Si la valeur apparaît entre guillemets, `"true"`, c'est du texte et ça ne marchera pas : supprime
   la ligne et recommence en tapant `true` sans guillemets.
4. Recharge le jeu : l'accueil affiche maintenant **📚 Bibliothèque**.

Tu peux ajouter d'autres administrateurs plus tard de la même façon.

---

## Étape 6 : La clé YouTube (pour importer des playlists)

La bibliothèque lit tes playlists YouTube grâce à une clé gratuite de la **YouTube Data API v3**.
Seule l'administratrice en a besoin, pas les joueurs.

1. Va sur https://console.cloud.google.com, avec le même compte Google.
2. En haut à gauche, à droite du logo « Google Cloud », clique sur le sélecteur de projet et choisis
   **ton projet Firebase** (même nom). S'il n'apparaît pas, regarde dans l'onglet **Tous**. N'importe
   quel projet, même « My First Project », fonctionne aussi.
3. **Activer l'API** : ouvre
   https://console.cloud.google.com/apis/library/youtube.googleapis.com puis clique sur **Activer**.
4. **Créer la clé** : ouvre https://console.cloud.google.com/apis/credentials puis clique sur
   **+ Créer des identifiants → Clé API**. Copie la clé (elle commence par `AIza`).
5. **Protéger la clé** (recommandé) : clique sur la clé dans la liste, puis :
   - **Restrictions relatives aux applications → Sites Web** : ajoute
     `https://julie-hitster.web.app/*` et `https://julie-hitster.firebaseapp.com/*` ;
   - **Restrictions d'API → Restreindre la clé** : coche seulement **YouTube Data API v3** ;
   - **Enregistrer**.
6. Dans le jeu : **📚 Bibliothèque** → ouvre les **réglages** → colle la clé dans **Clé API YouTube**.
   Le navigateur s'en souvient ; il faudra la recoller sur un autre ordinateur.

Le quota gratuit (10 000 unités par jour) suffit largement pour importer des playlists.

---

## Étape 7 : Remplir ta bibliothèque

Dans **📚 Bibliothèque** :
1. **Ajouter une liste** : colle le lien d'une playlist YouTube **publique** ou **non répertoriée**
   (pas une liste privée, ni « J'aime » / mix de YouTube Music).
2. Le jeu lit les chansons et cherche l'année de chacune sur MusicBrainz, environ une chanson toutes
   les 2 secondes : une playlist de 300 chansons prend une dizaine de minutes. Tu peux laisser l'onglet
   ouvert et faire autre chose.
3. Vérifie les années marquées **⚠ Année à vérifier** et corrige-les au besoin.

Le README du projet explique tout le reste : corrections d'années, import, musique classique, bingo.

### Raccourci : partir d'une bibliothèque existante
La personne qui t'a partagé le jeu peut t'envoyer sa bibliothèque déjà vérifiée :
1. **Elle** : console Firebase de son projet → Realtime Database → survole le nœud `songs` →
   menu **⋮** → **Exporter JSON**. Elle fait de même pour `artists` et `playlists`, puis t'envoie
   les 3 fichiers.
2. **Toi** : dans ta Realtime Database, crée les nœuds `songs`, `artists` et `playlists` s'ils
   n'existent pas (avec n'importe quelle valeur temporaire), puis pour chacun : menu **⋮** →
   **Importer JSON** → choisis le fichier correspondant. ⚠ L'import **remplace** tout le contenu du
   nœud choisi : n'importe **jamais** à la racine de la base, tu effacerais `admins`.

---

## Mettre à jour le jeu plus tard

Quand tu reçois une nouvelle version du code :
1. Remplace les fichiers, **sauf** `public/js/firebase-config.js` et `.firebaserc`, qui contiennent
   tes réglages. Sinon, refais l'étape 3.
2. Dans `public/index.html`, augmente le numéro `?v=` des 6 lignes CSS/JS (par exemple
   `?v=2026120316` → `?v=2026120317`). Sans cela, les navigateurs gardent l'ancienne version jusqu'à
   une heure.
3. Dans le terminal, depuis le dossier du jeu : `firebase deploy`.

---

## En cas de problème

| Symptôme | Cause probable |
|---|---|
| Page blanche ou « Permission denied » dans la console du navigateur (F12) | `firebase-config.js` mal rempli, connexion **Anonyme** pas activée, ou règles pas déployées : refais `firebase deploy`. |
| « Connexion admin » ne fait rien ou affiche une erreur | Fournisseur **Google** pas activé (étape 2.1). |
| Toujours « pas administrateur » | Identifiant mal copié, ou `true` entré comme texte (étape 5). |
| « Clé API YouTube invalide » | La clé doit commencer par `AIza` et faire 39 caractères. |
| La playlist ne se charge pas | API YouTube pas activée (étape 6.3), restriction de site mal écrite, ou playlist privée. |
| `firebase deploy` : « not authorized » / « permission denied » | `.firebaserc` contient encore `mon-hitster` (étape 3.2), ou `firebase login` avec un autre compte Google. |
| Le jeu affiche l'ancienne version | Numéro `?v=` pas augmenté, ou attendre une heure / vider le cache. |
