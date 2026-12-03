# mon-hitster

Jeu Hitster multijoueur, HTML/CSS/JS vanilla, hébergé sur Firebase (projet `mon-hitster`, https://mon-hitster.web.app).
- public/js/firebase-config.js  → config Firebase (remplie) + connexion (anonyme pour tous, Google pour l'admin)
- public/js/youtube.js          → API YouTube + recherche d'années MusicBrainz (l'année du titre YouTube est ignorée)
- public/js/game.js             → logique pure du jeu (ligne du temps)
- public/js/bingo.js            → logique pure du Bingo musical (grilles, catégories, joker, lignes)
- public/js/app.js              → UI, Firebase sync, outil « Banque de chansons »
- database.rules.json           → règles de sécurité (games, songs, artists, playlists, admins…)
- Musique classique : année de composition (pas l'enregistrement), entrée par import en forme longue
  (titre, artiste, solo/groupe propres à la chanson : fixTitle, fixArtist, type) ; années dès 1500 (Game.MIN_YEAR, aussi l'année de départ par défaut des parties). Voir README.
- Pas de framework, pas de build step
- Deploy : firebase deploy
- **Avant chaque deploy** : augmenter le numéro `?v=` des fichiers CSS/JS dans public/index.html
  (sinon les navigateurs gardent les anciens fichiers jusqu'à 1 h)
