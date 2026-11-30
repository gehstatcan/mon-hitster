# mon-hitster

Jeu de type Hitster en temps réel, alimenté par tes playlists YouTube.
Chaque joueur écoute un extrait et doit placer la chanson au bon endroit dans sa ligne du temps.

**En ligne :** https://mon-hitster.web.app

---

## Structure du projet

```
mon-hitster/
├── public/
│   ├── index.html              ← app principale (charge le SDK Firebase)
│   ├── css/style.css           ← styles mobile-first
│   └── js/
│       ├── firebase-config.js  ← config Firebase + connexion anonyme
│       ├── youtube.js          ← playlists YouTube et recherche des années
│       ├── game.js             ← logique du jeu (sans DOM)
│       └── app.js              ← interface et synchro Firebase
├── firebase.json               ← config Hosting et Database
├── database.rules.json         ← règles Realtime Database
└── README.md
```

Pas de framework, pas d'étape de build : les fichiers de `public/` sont servis tels quels.

---

## Configuration (déjà faite pour mon-hitster)

- **Firebase** : projet `mon-hitster`, avec Realtime Database et l'authentification **anonyme** activées.
  La config est dans `public/js/firebase-config.js`.
  Les règles (`database.rules.json`) n'autorisent que les joueurs connectés.
- **Clé API YouTube Data v3** : à créer dans Google Cloud Console
  (APIs & Services → Identifiants → Clé API). On la saisit dans l'app au moment de créer une partie.
  Le navigateur la garde ensuite en mémoire.
  Penser à la limiter aux sites `https://mon-hitster.web.app/*` et `https://mon-hitster.firebaseapp.com/*`.

---

## Déployer

```bash
npm install -g firebase-tools   # une seule fois
firebase login                  # une seule fois
firebase deploy
```

Développement local : `firebase serve`, puis ouvrir http://localhost:5000

---

## Comment jouer

### Créer une partie
1. Ouvrir l'app → **Créer une partie**.
2. Choisir le mode :
   - **Multijoueur** : chacun joue sur son téléphone.
   - **Local** : tout le monde joue sur le même téléphone.
3. Entrer son nom et la clé API YouTube.
4. Ajouter au moins une **playlist YouTube publique ou non répertoriée**, en collant son lien.
   Avec plusieurs playlists, on peut donner un pourcentage à chacune.
   Les playlists automatiques de YouTube Music (J'aime, mix…) ne sont pas accessibles :
   il faut créer une playlist manuelle.
5. Régler les options :
   - nombre de cartes pour gagner ;
   - afficher ou non les infos de la chanson et la vidéo ;
   - durée de l'extrait ;
   - année minimum des chansons.

### Rejoindre (mode multijoueur)
L'hôte partage le **code** (4 lettres, ex. KMTR) ou le lien de la partie.
Les autres joueurs choisissent **Rejoindre avec un code**.
L'hôte appuie sur **Lancer la partie** quand tout le monde est là.

### Un tour
1. Le joueur actif appuie sur **Tirer une carte** et écoute l'extrait.
2. Il place la chanson dans sa ligne du temps.
   Chaque joueur commence avec une carte d'ancrage, une année tirée au hasard.
3. Si le placement est bon, la carte est ajoutée à sa ligne du temps et il gagne 1 point.
4. Si l'année semble fausse, **Corriger l'année ✎** permet de la rectifier.
   La correction est mémorisée sur l'appareil.

### Fin de partie
- Quand un joueur atteint le nombre de cartes visé, on termine le tour pour que tout le monde ait joué autant de fois.
- Le meilleur score gagne.
- En cas d'égalité, il y a une prolongation :
  les joueurs en retard sont éliminés et les ex aequo rejouent un tour, jusqu'à ce qu'il n'en reste qu'un.

---

## D'où viennent les années ?

1. Une année écrite dans le titre de la vidéo, par exemple « Africa (1982) ».
2. Sinon, la date de mise en ligne de la vidéo.
3. Pendant la partie, l'année est vérifiée sur MusicBrainz, une base de données musicale libre,
   pour retrouver la date de première sortie.

Les chansons trop récentes, c'est-à-dire sorties depuis moins de 3 ans, sont exclues.
Une partie contient au maximum 80 chansons.

---

## Pas encore branché

Le code contient une connexion Google (OAuth) pour lire les vidéos aimées et les playlists privées.
Elle n'est pas activée dans l'interface, et `oauthClientId` n'est pas configuré.

---

## Coûts

Firebase (plan gratuit Spark) et l'API YouTube Data (10 000 unités par jour) suffisent pour jouer entre amis : **0 $**.
