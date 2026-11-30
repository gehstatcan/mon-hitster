# Hitster — Ta Bibliothèque YouTube

Jeu Hitster multijoueur en temps réel, alimenté par ta bibliothèque YouTube Music.

---

## Structure du projet

```
hitster-youtube/
├── public/
│   ├── index.html          ← app principale
│   ├── css/style.css       ← styles mobile-first
│   └── js/
│       ├── firebase-config.js  ← ⚠️ À configurer
│       ├── youtube.js          ← API YouTube
│       ├── game.js             ← logique du jeu
│       └── app.js              ← contrôleur UI
├── firebase.json           ← config deploy
├── database.rules.json     ← règles Realtime DB
└── README.md
```

---

## Mise en place (30 min environ)

### Étape 1 — Créer un projet Firebase (gratuit)

1. Va sur **https://console.firebase.google.com**
2. Clique **Créer un projet** → donne-lui un nom (ex. `hitster-moi`)
3. Désactive Google Analytics (pas nécessaire) → **Créer**

### Étape 2 — Activer Realtime Database

1. Dans le menu gauche : **Build → Realtime Database**
2. Clique **Créer une base de données**
3. Choisis la région (us-central1 ou europe-west1)
4. Démarre en **mode test** (pour l'instant)

### Étape 3 — Créer une app Web

1. Dans les paramètres du projet (⚙️ en haut à gauche) → **Ajouter une application → Web**
2. Donne-lui un nom (ex. `hitster-web`)
3. Coche **Firebase Hosting**
4. Clique **Enregistrer l'app**
5. **Copie le bloc `firebaseConfig`** qui s'affiche

### Étape 4 — Coller la config dans le code

Ouvre `public/js/firebase-config.js` et remplace les valeurs :

```js
const FIREBASE_CONFIG = {
  apiKey: "AIzaSy...",           // ← colle ici
  authDomain: "mon-projet.firebaseapp.com",
  databaseURL: "https://mon-projet-default-rtdb.firebaseio.com",
  projectId: "mon-projet",
  storageBucket: "mon-projet.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123...",
};
```

### Étape 5 — Clé API YouTube (pour ta bibliothèque)

1. Va sur **https://console.cloud.google.com**
2. Sélectionne le même projet Google Cloud que ton projet Firebase
   (ou crée-en un nouveau)
3. **APIs & Services → Bibliothèque** → recherche **YouTube Data API v3** → Activer
4. **APIs & Services → Identifiants → Créer des identifiants → Clé API**
5. Copie la clé — tu la saisiras dans l'app au moment de créer une partie

### Étape 6 — Installer Firebase CLI et déployer

```bash
# Installer Firebase CLI (une seule fois)
npm install -g firebase-tools

# Se connecter
firebase login

# Dans le dossier du projet
cd hitster-youtube
firebase use --add   # sélectionne ton projet Firebase

# Déployer !
firebase deploy
```

Firebase te donnera une URL du type :
**https://hitster-moi.web.app**

Partage cette URL avec tes amis — chacun l'ouvre sur son téléphone !

---

## Comment jouer

1. **L'hôte** ouvre l'app → **Créer une partie**
   - Entre son prénom
   - Colle sa clé API YouTube
   - Appuie sur **Créer et inviter**
2. Un **code de partie** (ex. JAZZ) s'affiche → l'hôte le partage ou appuie sur **Partager le lien**
3. **L'autre joueur** ouvre le lien sur son téléphone → **Rejoindre avec un code**
4. L'hôte appuie sur **Lancer la partie** quand tout le monde est là
5. À chaque tour, le joueur actif :
   - Appuie sur **Tirer une carte**
   - Écoute l'extrait YouTube (30 sec)
   - Place la chanson au bon endroit dans sa timeline
6. **Premier à atteindre 10 cartes gagne !**

---

## Mode démo (sans clé API)

Si tu ne saisis pas de clé API, le jeu utilise 20 chansons de démo célèbres. Pratique pour tester !

---

## Utiliser tes vraies playlists YouTube

Pour accéder à tes liked videos et playlists privées, il faut OAuth :

1. Dans Google Cloud Console → **APIs & Services → Identifiants → Créer des identifiants → ID client OAuth 2.0**
2. Type : **Application Web**
3. Origines JS autorisées : `https://ton-projet.web.app`
4. URIs de redirection : `https://ton-projet.web.app/`
5. Copie l'**ID client** et ajoute-le dans `firebase-config.js` :

```js
const FIREBASE_CONFIG = {
  // ... tes valeurs Firebase ...
  oauthClientId: "123456789-abc.apps.googleusercontent.com",  // ← ajoute ça
};
```

Dans l'app, coche **Mes playlists** → un bouton **Se connecter →** apparaîtra.

---

## Développement local

```bash
# Serveur local (sans déployer)
firebase serve

# Ou simplement ouvrir public/index.html dans un navigateur
# (certaines fonctionnalités YouTube nécessitent HTTPS)
```

---

## Coûts

- **Firebase Hosting** : gratuit jusqu'à 10 GB/mois de transfert
- **Realtime Database** : gratuit jusqu'à 1 GB de stockage, 10 GB/mois de téléchargement
- **YouTube Data API v3** : gratuit à 10 000 unités/jour (largement suffisant)

**Total : 0 €** pour un usage entre amis.
