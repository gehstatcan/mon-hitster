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

- **Firebase** : projet `mon-hitster`, avec Realtime Database et deux connexions activées :
  **anonyme** (tous les joueurs) et **Google** (l'administrateur).
  La config est dans `public/js/firebase-config.js`, les règles dans `database.rules.json`.
- **Administrateurs** : ajoutés à la main dans la console Firebase
  (Realtime Database → `admins` → `<identifiant>` : `true`).
  L'identifiant s'affiche sur l'accueil après « 🔑 Connexion admin ».
- **Clé API YouTube Data v3** : seulement pour l'administrateur, dans la Bibliothèque.
  À limiter aux sites `https://mon-hitster.web.app/*` et `https://mon-hitster.firebaseapp.com/*`.

---

## Déployer

```bash
npm install -g firebase-tools   # une seule fois
firebase login                  # une seule fois (firebase login --reauth si la session a expiré)
firebase deploy
```

**Avant chaque déploiement**, augmenter le numéro `?v=` des fichiers CSS/JS dans `public/index.html`,
sinon les navigateurs gardent les anciens fichiers jusqu'à une heure.

Développement local : `python -m http.server 5000 -d public`, puis ouvrir http://localhost:5000

---

## La bibliothèque (administrateur)

Accueil → **🔑 Connexion admin** → **📚 Bibliothèque**.

- **Ajouter une liste** : coller le lien d'une liste YouTube publique ou non répertoriée.
  Les listes automatiques de YouTube Music (J'aime, mix…) ne sont pas accessibles.
- **Synchroniser** : relit la liste sur YouTube, ajoute les nouvelles chansons et cherche leur année
  sur MusicBrainz (une recherche toutes les 2 secondes, chaque résultat est enregistré aussitôt).
- **Renommer**, **Supprimer** (les chansons et leurs années restent dans la banque).
- **Chansons** : vérifier les années, **Corriger** à la main, **🚫 Exclure** une chanson,
  **Reprendre les échecs** (MusicBrainz indisponible) et **Relancer les introuvables**.
- **Effacer l'historique des parties**.
- **Pays des joueurs** (CA par défaut) : sert à repérer les vidéos bloquées dans ce pays.

**Années à vérifier.** Dans l'écran Chansons, un badge « ⚠ Année à vérifier » signale les années
probablement prises sur une réédition : sortie postérieure à la mise en ligne de la vidéo, date approximative,
sortie retenue qui mentionne une autre version (« 50th Anniversary », « Remaster », « Symphonic »…) ou qui
ressemble à une compilation. Corriger l'année, ou cliquer sur « ✓ C'est correct », retire le badge.
Les rééditions sans aucun indice (ex. un vieux classique daté d'un single des années 70) restent invisibles.

**Vidéos non jouables.** À chaque synchronisation, chaque vidéo est vérifiée : privée ou supprimée,
intégration interdite, bloquée dans le pays des joueurs, ou réservée aux adultes. Ces chansons sont marquées
« ⚠ Non jouable » (avec la raison), comptées à part et écartées des parties ; il suffit de les remplacer
dans la liste YouTube puis de resynchroniser. Les blocages invisibles à l'avance (droits musicaux sur les
autres sites) sont attrapés pendant la partie : le jeu passe à la carte suivante et, sur l'appareil de
l'administrateur, marque la chanson « non jouable ». Une vidéo dont le son a été retiré reste indétectable.

---

## Plein écran et tablette

- **Bouton ⛶** sur l'accueil et dans l'en-tête de la partie : plein écran. Pour quitter : le même bouton,
  **Échap** sur un ordinateur, ou un balayage depuis le bord de l'écran sur tablette.
- **Comme une application** : dans Chrome, menu **⋮ → Ajouter à l'écran d'accueil** (ou **Installer l'application**).
  L'icône ▶ ouvre alors le jeu directement en plein écran (`public/manifest.json`, icônes dans `public/icons/`).

---

## Comment jouer

### Créer une partie
1. Ouvrir l'app → **Créer une partie**.
2. Choisir le mode :
   - **Chacun son écran** : chacun joue sur son téléphone ;
   - **Même écran** : tout le monde joue sur le même téléphone.
3. Entrer son nom.
4. **Cocher une ou plusieurs listes**. Un % est facultatif : les listes sans % se partagent le reste,
   et si aucun % n'est donné, les chansons sont tirées au hasard parmi toutes les listes cochées.
5. Choisir la **plage d'années** (par défaut de 1900 à l'année courante : toutes les chansons).
6. Régler les options : cartes pour gagner, afficher titre/artiste et vidéo, durée de l'extrait.

Aucune clé API n'est nécessaire pour jouer.

### Rejoindre (mode multijoueur)
L'hôte partage le **code** (consonnes et voyelles en alternance, ex. BALU) ou le lien de la partie.
Les autres joueurs choisissent **Rejoindre avec un code**.
L'hôte appuie sur **Lancer la partie** quand tout le monde est là.

**Le grand écran.** En mode « Chacun son écran », l'appareil qui crée la partie (laptop ou tablette
branché au haut-parleur) **joue toute la musique**, y compris pendant les tours des autres ; les téléphones
restent silencieux (« La musique joue sur le grand écran »). Tout grand écran affiche les rangées de tous
les joueurs, comme en « Même écran », et suit chaque tour en direct : la carte de la chanson pendant l'écoute,
puis le résultat (« Correct ! » ou « Raté ! », pochette, titre, artiste, année).

### Un tour
1. Le joueur actif appuie sur **Tirer une carte** et écoute l'extrait.
2. Il place la chanson dans sa ligne du temps.
   Chaque joueur commence avec une carte d'ancrage, une année tirée au hasard.
3. Si le placement est bon, la carte est ajoutée à sa ligne du temps et il gagne 1 point.
4. Sur l'appareil de l'administrateur, **Corriger l'année ✎** corrige l'année dans la banque.

### Fin de partie
- Quand un joueur atteint le nombre de cartes visé, on termine le tour pour que tout le monde ait joué autant de fois.
- Le meilleur score gagne.
- En cas d'égalité, il y a une prolongation :
  les joueurs en retard sont éliminés et les ex aequo rejouent un tour, jusqu'à ce qu'il n'en reste qu'un.

---

## Comment les cartes sont choisies

- Seules les chansons **avec une année vérifiée**, **non exclues** et **dans la plage d'années** sont jouables.
- **Une chanson ne sort qu'une fois par partie**, même si elle est dans plusieurs listes cochées,
  ou présente sous plusieurs vidéos (clip, version paroles…). Les vidéos sont reconnues comme la même chanson
  par leur titre propre et leur artiste principal. Une vidéo est alors choisie au hasard,
  et l'historique de l'une compte pour toutes.
- Les chansons jouées récemment sortent moins souvent (voir **Historique des parties** ci-dessous).
- Avec des %, chaque liste fournit sa part du paquet ; les listes sans % se partagent le reste à parts égales.
- Une partie contient au maximum 80 chansons, mélangées.

## Historique des parties

Le but : éviter de réentendre toujours les mêmes chansons d'une partie à l'autre.

**Ce qui est noté.** Chaque fois qu'une carte est tirée en partie, peu importe le mode et l'appareil,
la date est enregistrée pour cette chanson. L'historique est **partagé** : il compte toutes les parties,
peu importe qui les crée.

**L'effet sur le tirage.** Une chanson jouée n'est pas exclue, mais sa chance d'être tirée baisse,
puis remonte peu à peu :

| Jouée il y a… | Chance d'être tirée |
|---|---|
| quelques minutes | 10 % de la normale |
| 7 jours | environ 30 % |
| 15 jours | environ 55 % |
| 30 jours ou plus | 100 % (normale) |

Une chanson jamais jouée a toujours 100 %.

**Remise à zéro automatique.** Si, au moment de créer une partie, **75 % ou plus** des chansons disponibles
(listes cochées et plage d'années) ont été jouées dans les 30 derniers jours, l'historique est remis à zéro :
toutes les chansons retrouvent la même chance. Un message l'indique à la création.
Ça évite qu'une petite sélection ne propose plus que les quelques chansons restantes.

**Remise à zéro manuelle.** Dans la Bibliothèque, le bouton **« Effacer l'historique des parties »**
fait la même chose à tout moment.

**En coulisses (Firebase).**
- `history/<id vidéo>` : date de la dernière fois où la chanson a été tirée.
- `historyResetAt` : date de la dernière remise à zéro. Les dates plus anciennes sont ignorées.
  Rien n'est effacé, c'est juste un point de départ.
- Les dates viennent de l'horloge du serveur Firebase, et les règles n'acceptent que l'heure actuelle :
  un joueur ne peut pas fausser l'historique. Seul un administrateur peut supprimer une entrée.
- Les réglages (30 jours, 10 %, 75 %) sont en haut de la section « Paquet de cartes » de `public/js/game.js`.

## D'où viennent les années ?

Elles sont cherchées **une fois**, lors de la synchronisation d'une liste, sur **MusicBrainz**
(base de données musicale libre), puis enregistrées dans la banque de chansons (Firebase) :

1. le titre YouTube est nettoyé (« Official Video », « Remastered 2015 », « feat. », séparateurs…) ;
2. on cherche d'abord un **single**, sinon l'**enregistrement** en écartant compilations, versions live,
   remix et démos ; on garde la plus ancienne sortie ;
3. si rien n'est trouvé, on essaie en inversant artiste et titre.

L'année écrite dans le titre YouTube est volontairement ignorée (souvent celle d'une réédition).
Une correction manuelle l'emporte toujours. En partie, plus aucune recherche n'est faite.

---

## Coûts

Firebase (plan gratuit Spark) et l'API YouTube Data (10 000 unités par jour) suffisent pour jouer entre amis : **0 $**.
