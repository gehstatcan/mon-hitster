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

> Pour installer **sa propre copie** du jeu (autre projet Firebase, autre bibliothèque) :
> voir [INSTALLATION.md](INSTALLATION.md).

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
- **🎻 Musique classique** : case à cocher sur chaque liste, pour la face D du Bingo (voir plus bas).
- **Chansons** : chaque carte montre le titre YouTube, le **titre retenu** et l'**artiste retenu** (ceux que
  le jeu affiche en partie), puis permet de vérifier les années, **Corriger** à la main, **🚫 Exclure** une chanson,
  **🗑 Supprimer** une chanson de la banque (à retirer aussi de YouTube, sinon la prochaine synchro la rajoute),
  **Reprendre les échecs** (MusicBrainz indisponible) et **Relancer les introuvables**.
  **Copier la liste** copie un tableau séparé par des tabulations (à coller dans un tableur), avec le titre
  et l'artiste retenus.
- **Nettoyer les chansons sans liste (N)** : supprime de la banque les chansons qui ne sont plus dans aucune
  liste de la bibliothèque (retirées de YouTube puis synchronisées, ou liste supprimée). Le bouton n'apparaît
  que s'il y en a.
- **📥 Importer des corrections d'années** : coller une ligne par chanson, vérifier l'aperçu, puis appliquer
  (voir plus bas).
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
   À droite de chaque liste cochée : sa part réelle (« → 40 % »), ou, sans aucun %, sa part prévue
   d'après son nombre de chansons (« ≈ 40 % », plus pâle ; `Game.poolShares`). Une chanson présente
   dans deux listes compte pour moitié dans chacune. C'est une estimation : l'historique favorise en plus
   les chansons peu jouées.
5. Choisir la **plage d'années** (par défaut de 1500 à l'année courante : toutes les chansons,
   musique classique comprise, datée de sa composition).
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

## Bingo musical

Inspiré de Hitster Bingo. Logique pure dans `public/js/bingo.js`, écrans dans `public/js/app.js`.

**Appareils.** L'appareil qui crée la partie (tablette ou laptop) est l'**écran de gestion** : roulette,
musique, chrono, réponses et grilles de tous. Ce n'est pas un joueur. Tous les joueurs, l'hôte compris,
rejoignent avec leur téléphone (un onglet de navigateur = un joueur).

**Grille.** Faces A, B et C : 5 × 5, 5 catégories de couleur, 5 cases de chaque. Face D : 4 × 4,
4 catégories, 4 cases de chaque. Les cases sont mélangées au hasard, mais jamais 3 cases de la même couleur
collées à l'horizontale ou à la verticale (les diagonales sont permises).

| Face | Catégories |
|---|---|
| **A** (débutants) | Solo ou groupe, Avant X ? (X = année médiane du paquet), À 4 ans près, Décennie, À 2 ans près |
| **B** (intermédiaires) | Titre, Titre ou artiste, Nom de l'artiste ou du groupe, Décennie, À 3 ans près |
| **C** (experts) | Titre, Année exacte, Nom de l'artiste ou du groupe, Décennie, À 3 ans près |
| **D** (classique, 4 × 4) | Compositeur, Titre de l'œuvre, Période, À 20 ans près |

La face B est la face C où « Année exacte » est remplacée par « Titre ou artiste » (trouver l'un des deux
suffit). Les catégories communes gardent la même place, donc la même couleur, d'une face à l'autre.

La taille de grille et le sac de la roulette de chaque face sont dans `BOARDS`, en haut de `public/js/bingo.js`.

**Une chanson.**
1. L'écran de gestion fait tourner la roulette : une catégorie pour tout le monde, puis la musique démarre.
2. Chacun répond sur son téléphone. Le premier « J'ai fini » lance le chrono pour les autres.
3. Révélation (chrono écoulé, tout le monde a fini, ou « Révéler maintenant ») : vert = bon,
   rouge = raté ou pas de réponse. Option **Musique** (à la création, et bouton « 🎵 Musique : … » pendant
   la partie) : soit elle **continue** (par défaut) jusqu'au prochain tour de roulette ou « ⏹ Arrêter la
   musique » sous la carte de la chanson, soit elle **s'arrête à la révélation**. « 🔊 Réécouter » la relance.
4. Qui a bon coche une case de la couleur de la catégorie (une seule par chanson).
   - Catégories que le jeu juge lui-même (années, décennie, Solo ou groupe, Avant X ?) : seules les
     bonnes réponses peuvent cocher. Si l'année de la banque est fausse, l'administrateur la corrige
     sur l'écran de gestion (« Corriger l'année ✎ ») : les verdicts se recalculent.
   - Titre, artiste, titre ou artiste (faces B et C), compositeur et titre de l'œuvre (face D) : les joueurs
     se jugent entre eux,
     chacun coche s'il a bon.

**Joker** (environ 1 chanson sur N, jamais deux de suite) : dans l'ordre des « J'ai fini », le premier qui a bon
coche **n'importe quelle case**. Si le jeu peut juger la catégorie, il désigne ce gagnant tout seul ;
pour le titre et l'artiste, chacun à son tour répond « ✓ J'ai bon » ou « ✗ Raté » (au suivant).
Trois modes, choisis à la création (le dernier choix est retenu) :

| Mode | Pendant un joker |
|---|---|
| **Désactivé** | Jamais de joker. |
| **Seul le gagnant coche** (par défaut) | Le gagnant coche n'importe quelle case ; personne d'autre ne coche. |
| **Gagnant + les autres** | Le gagnant coche n'importe quelle case ; les autres qui ont bon cochent une case de la catégorie, comme pour une chanson normale. |

Sur l'écran de gestion, le bouton « 🃏 Joker : … » passe d'un mode à l'autre pendant la partie. Le mode est fixé
au tour de roulette (`round.jokerAll`) : un changement s'applique au tour suivant. Désactivé, le compteur
« chansons depuis le dernier joker » s'arrête.

**Tout le monde a coché ?** À la révélation, la liste des réponses indique pour chaque joueur
« ✕ cochée », « ⌛ doit cocher » (bonne réponse vérifiée ou joker gagné, mais pas encore de croix) ou
« ? coche s'il a bon » (titre / artiste). Si quelqu'un doit encore cocher, le premier appui sur
« Tourner la roulette » demande confirmation (« ⚠ N joueurs n'ont pas coché : tourner quand même ? »).

**Corriger une grille : « 🔓 Ouvrir les grilles ».** À la révélation, l'écran de gestion peut ouvrir les
grilles : chaque joueur coche ou décoche alors **n'importe quelle case** de sa grille (les joueurs sont
responsables de leurs corrections). « 🔒 Fermer les grilles », ou le prochain tour de roulette, les referme.
Une croix ajoutée ainsi est enregistrée avec la valeur `-n` (n = numéro de la chanson) au lieu de `n` :
elle compte pour les lignes, mais n'empêche pas de cocher la case normale de la chanson.

**Réglages pendant la partie.** Sur l'écran de gestion, boutons − / + pour le **chrono** (5 à 120 s)
et la fréquence des **jokers** (1 sur 3 à 1 sur 50), le **mode du joker** (voir plus haut) et la **musique**
(continue ou s'arrête à la révélation).

**Fin de partie.**
- Une ligne, une colonne ou une diagonale complète : l'écran de gestion annonce « HITSTER ! »
  après que tout le monde a coché sa case. Plusieurs lignes à la même chanson : égalité, les ex aequo
  continuent seuls, le premier qui complète une nouvelle ligne gagne.
- Fin du paquet : ajouter 30 chansons des mêmes listes, ou terminer (le plus de lignes, puis de cases).
- **Rejouer** : mêmes joueurs, nouvelles grilles, face A, B, C ou D au choix ; le paquet continue.

### Face D : musique classique

Pour les listes de musique classique, où l'« artiste » de la banque est le compositeur et l'année celle
de la composition (voir **Musique classique** plus bas).

- **Période** : 4 boutons, jugés par le jeu d'après l'année de la banque. Les frontières sont
  conventionnelles, dans `PERIODS` en haut de `public/js/bingo.js` :

  | Période | Années |
  |---|---|
  | Baroque | avant 1750 |
  | Classique | 1750 – 1819 |
  | Romantique | 1820 – 1899 |
  | Moderne | 1900 et + |

  Les plages sont rappelées dans la salle d'attente, sous chaque bouton du téléphone, et l'année est
  affichée à la révélation (« Romantique (1824) »). Une œuvre à cheval suit son année : la 9ᵉ de Beethoven
  (1824) est romantique. Corriger l'année (banque ou écran de gestion) change aussi la période.
- **Listes 🎻.** Une liste est marquée « Musique classique » dans la Bibliothèque (champ `classical` de
  `playlists/<id>`). À la création, en face D, les listes 🎻 passent en tête de la liste. Un **avertissement**,
  sans blocage, s'affiche si une liste cochée n'est pas 🎻 en face D, ou si une liste 🎻 est cochée en face A, B ou C.

### La roulette : un sac de billes

Le hasard pur fait des séries (la même catégorie trois fois de suite) et peut oublier une couleur longtemps.
La roulette tire donc des **billes dans un sac** :

- le sac contient **25 billes**, 5 par catégorie (face D : **16 billes**, 4 par catégorie) ;
- chaque tour retire une bille, sans la remettre ;
- après **10 tirages** (face D : **8**), on remet toutes les billes dans le sac (on garde ainsi une bonne
  part de hasard) ;
- si la catégorie tirée ne peut pas être posée pour cette chanson (Solo ou groupe d'un artiste au type
  inconnu), on tire parmi les autres billes et celle-là reste dans le sac.

Pour changer ce comportement, modifier `bagPerCat` et `bagRefillAfter` de la face voulue dans `BOARDS`,
en haut de `public/js/bingo.js`. Exemples pour les faces A, B et C (5 catégories) :

| Réglage | Effet |
|---|---|
| `bagPerCat: 5, bagRefillAfter: 10` | réglage actuel : un peu moins de séries qu'au hasard pur |
| `bagPerCat: 1, bagRefillAfter: 5` | chaque catégorie exactement une fois tous les 5 tours |
| `bagPerCat: 2, bagRefillAfter: 10` | chaque catégorie exactement 2 fois tous les 10 tours |
| `bagRefillAfter: 1` | hasard pur |

Pour la face D (4 catégories), l'équivalent du réglage actuel est `bagPerCat: 4, bagRefillAfter: 8`.

Le contenu du sac est gardé dans la partie (`games/<code>/bag` et `bagDrawn`) ; « Rejouer » repart d'un sac plein.

---

## Tirage de cartes (bingo en carton)

Pour jouer avec un jeu de bingo physique (grilles, jetons et roulette en carton) : l'appli remplace
seulement les cartes. À la création, choisir **Jeu → Tirage de cartes**, puis les listes, les % et les
années comme d'habitude. Code dans `public/js/app.js` (section « Tirage de cartes »).

- **Un seul appareil** (tablette ou laptop sur un haut-parleur) : pas de joueurs, pas de code de partie,
  rien dans Firebase sauf l'historique des chansons jouées. Recharger la page ou quitter perd le paquet.
- **🎴 Tirer une carte** : la musique démarre (lecteur caché), la réponse reste cachée.
- **👁 Révéler** : année, titre, artiste, décennie, solo ou groupe, et la période (« 🎻 Romantique ») si la
  chanson vient d'une liste 🎻 cochée. La musique continue jusqu'à la carte suivante ou « ⏹ Arrêter la musique ».
- Vidéo refusée par YouTube : la carte sort du paquet et la suivante est tirée toute seule.
- **Cartes tirées** : liste repliable des cartes déjà révélées, la plus récente en haut, pour vérifier un bingo.
- **Fin du paquet** : ajouter 30 chansons (mêmes listes, sans doublons) ou terminer.
- **Chrono**, réglé sur l'écran de tirage et retenu sur l'appareil : **Désactivé**, **Au tirage** (part avec
  la musique) ou **Au bouton** (« ⏱ Lancer le chrono »), de 5 à 120 s (25 s par défaut). Un bip fort
  à chacune des 3 dernières secondes (`DRAW_BEEP_FROM`), puis un long buzzer. À 0, la réponse n'est pas
  révélée toute seule. Révéler ou tirer une autre carte arrête le chrono.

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

### Importer des corrections

Bibliothèque → **📥 Importer des corrections d'années**. Une ligne par chanson, séparateurs `;`, `,` ou tabulation :

```
# forme courte : vidéo ; année ; commentaire
RV2niO0FSzA ; 1942 ; White Christmas — Bing Crosby
# forme longue : vidéo ; année ; solo|groupe|- ; titre — artiste
wfF0zHeU3Zs ; 1810 ; solo ; Für Elise — Ludwig van Beethoven
```

- La vidéo peut être son identifiant ou son lien. Les lignes vides et celles qui commencent par `#` sont ignorées.
- Un `?` après l'année (`1783 ?`) la signale comme incertaine : la ligne est décochée par défaut.
- La forme longue corrige aussi le **type** (solo/groupe, `-` = inchangé), le **titre** et l'**artiste**
  de la chanson. Ces corrections sont propres à la chanson : elles passent avant MusicBrainz et avant
  le type enregistré pour l'artiste, et elles restent après une nouvelle recherche ou une correction d'année.
- L'**Analyser** montre ce qui change ; rien n'est écrit avant **Appliquer**.

### Musique classique

MusicBrainz recense des enregistrements, pas des œuvres : pour le classique, il trouve l'année d'un disque
(compilation de 1991, single de 2020), qu'aucun joueur ne peut deviner. Pour le classique :

- l'année retenue est celle de la **composition** (ou de la première exécution), et non celle de l'enregistrement ;
- elle s'entre par **import**, en forme longue, avec le compositeur comme artiste ;
- **solo ou groupe** suit ce qu'on entend dans la vidéo : orchestre, chœur, duo ou trio = groupe ;
  un soliste (piano, orgue, voix), même accompagné = solo ;
- les années sont acceptées à partir de **1500** (`Game.MIN_YEAR`, et règle `songs/year` dans
  `database.rules.json`) ;
- la plage d'années d'une partie commence à 1500 par défaut : le classique est donc inclus ;
- au Bingo, la décennie s'écrit en entier hors du XXe siècle (« Années 1780 ») ;
- au Bingo, la **face D** est faite pour ces listes : cocher **🎻 Musique classique** sur la liste dans la
  Bibliothèque.

---

## Coûts

Firebase (plan gratuit Spark) et l'API YouTube Data (10 000 unités par jour) suffisent pour jouer entre amis : **0 $**.
