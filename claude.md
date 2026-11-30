# mon-hitster

Jeu Hitster multijoueur, HTML/CSS/JS vanilla, hébergé sur Firebase (projet `mon-hitster`, https://mon-hitster.web.app).
- public/js/firebase-config.js  → config Firebase (remplie) + init et connexion anonyme (initFirebase / waitForFirebase)
- public/js/youtube.js          → API YouTube, années via titre / date d'upload / MusicBrainz
- public/js/game.js             → logique pure du jeu
- public/js/app.js              → UI et Firebase sync
- Pas de framework, pas de build step
- Deploy : firebase deploy
