# mon-hitster

Jeu Hitster multijoueur, HTML/CSS/JS vanilla, hébergé sur Firebase (projet `mon-hitster`, https://mon-hitster.web.app).
- public/js/firebase-config.js  → config Firebase (remplie) + connexion (anonyme pour tous, Google pour l'admin)
- public/js/youtube.js          → API YouTube + recherche d'années MusicBrainz (l'année du titre YouTube est ignorée)
- public/js/game.js             → logique pure du jeu
- public/js/app.js              → UI, Firebase sync, outil « Banque de chansons »
- database.rules.json           → règles de sécurité (games, songs, artists, playlists, admins…)
- Pas de framework, pas de build step
- Deploy : firebase deploy
- **Avant chaque deploy** : augmenter le numéro `?v=` des fichiers CSS/JS dans public/index.html
  (sinon les navigateurs gardent les anciens fichiers jusqu'à 1 h)
