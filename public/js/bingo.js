// ─────────────────────────────────────────────────────────────
//  BINGO MUSICAL — logique pure (pas de DOM, pas de Firebase)
// ─────────────────────────────────────────────────────────────
//
// Déroulement d'une chanson :
//   1. l'écran de gestion fait tourner la roulette → une catégorie (la même pour tous) ;
//   2. tout le monde écrit sa réponse sur son téléphone ; le premier « J'ai fini »
//      lance le chrono pour les autres ;
//   3. révélation, puis chacun coche une case de la couleur de la catégorie
//      (n'importe quelle case pour le gagnant d'un joker) ;
//   4. une ligne, une colonne ou une diagonale complète gagne.
// Le jugement des réponses est fait par les joueurs : checkAnswer ne sert que d'aide.

const Bingo = (() => {

  const SIZE = 5;                 // grille par défaut : 5 × 5 (faces A, B et C)
  const CELLS = SIZE * SIZE;

  // Une couleur par catégorie (même position dans toutes les faces ; la face D n'utilise que les 4 premières)
  const COLORS = ['#8b5cff', '#ff3d9a', '#2ec4b6', '#ffb020', '#3fa7ff'];

  // Périodes de la musique classique, d'après l'année de composition (frontières conventionnelles)
  const PERIODS = [
    { name: 'Baroque',    until: 1750 },
    { name: 'Classique',  until: 1820 },
    { name: 'Romantique', until: 1900 },
    { name: 'Moderne',    until: Infinity },
  ];
  function periodOf(year) {
    if (!(year > 0)) return '';
    return PERIODS.find(p => year < p.until).name;
  }
  // Plage d'années d'une période, pour l'afficher : « avant 1750 », « 1750 – 1819 », « 1900 et + »
  function periodRange(name) {
    const i = PERIODS.findIndex(p => p.name === name);
    if (i < 0) return '';
    const from = i > 0 ? PERIODS[i - 1].until : null, until = PERIODS[i].until;
    if (from === null) return `avant ${until}`;
    if (until === Infinity) return `${from} et +`;
    return `${from} – ${until - 1}`;
  }

  // answer : 'choice' (boutons), 'year' (année), 'decade' (décennie), 'text' (saisie libre)
  // tolerance : écart accepté en années ; exactBonus : l'année exacte permet de retirer une croix
  const FACES = {
    A: [
      { id: 'type',   label: 'Solo ou groupe', short: 'Solo/Groupe', answer: 'choice', choices: ['Solo', 'Groupe'] },
      { id: 'before', label: 'Avant {pivot} ?', short: 'Avant {pivot}', answer: 'choice', choices: ['Oui', 'Non'] },
      { id: 'near4',  label: 'À 4 ans près',    short: '± 4 ans',  answer: 'year', tolerance: 4, exactBonus: true },
      { id: 'decade', label: 'Décennie',        short: 'Décennie', answer: 'decade' },
      { id: 'near2',  label: 'À 2 ans près',    short: '± 2 ans',  answer: 'year', tolerance: 2, exactBonus: true },
    ],
    // Intermédiaires : la face experts, avec « Titre ou artiste » à la place de « Année exacte »
    // (les catégories communes gardent leur place, donc leur couleur)
    B: [
      { id: 'title',  label: 'Titre de la chanson', short: 'Titre',    answer: 'text' },
      { id: 'either', label: 'Titre ou artiste',    short: 'Titre/Artiste', answer: 'text' },
      { id: 'artist', label: "Nom de l'artiste ou du groupe", short: 'Artiste',  answer: 'text' },
      { id: 'decade', label: 'Décennie',            short: 'Décennie', answer: 'decade' },
      { id: 'near3',  label: 'À 3 ans près',        short: '± 3 ans',  answer: 'year', tolerance: 3 },
    ],
    C: [
      { id: 'title',  label: 'Titre de la chanson', short: 'Titre',    answer: 'text' },
      { id: 'exact',  label: 'Année exacte',        short: 'Année',    answer: 'year', tolerance: 0 },
      { id: 'artist', label: "Nom de l'artiste ou du groupe", short: 'Artiste',  answer: 'text' },
      { id: 'decade', label: 'Décennie',            short: 'Décennie', answer: 'decade' },
      { id: 'near3',  label: 'À 3 ans près',        short: '± 3 ans',  answer: 'year', tolerance: 3 },
    ],
    // Musique classique : l'« artiste » de la banque est le compositeur, l'année est celle de la composition
    D: [
      { id: 'artist', label: 'Compositeur',        short: 'Compositeur', answer: 'text' },
      { id: 'title',  label: "Titre de l'œuvre",   short: 'Œuvre',    answer: 'text' },
      { id: 'period', label: 'Période',            short: 'Période',  answer: 'choice', choices: PERIODS.map(p => p.name) },
      { id: 'near20', label: 'À 20 ans près',      short: '± 20 ans', answer: 'year', tolerance: 20 },
    ],
  };

  const FACE_NAMES = { A: 'Face A : débutants', B: 'Face B : intermédiaires', C: 'Face C : experts', D: 'Face D : classique' };
  const CLASSICAL_FACE = 'D';     // face de la musique classique (listes 🎻)
  const FACE_IDS = Object.keys(FACES);

  // Taille de grille et sac de la roulette, par face. Grille de size × size cases,
  // autant de cases par catégorie (size × size / nombre de catégories).
  // Sac : bagPerCat billes par catégorie, remis à neuf après bagRefillAfter tirages (voir plus bas).
  const BOARDS = {
    A: { size: 5, bagPerCat: 5, bagRefillAfter: 10 },
    B: { size: 5, bagPerCat: 5, bagRefillAfter: 10 },
    C: { size: 5, bagPerCat: 5, bagRefillAfter: 10 },
    D: { size: 4, bagPerCat: 4, bagRefillAfter: 8 },
  };
  function boardOf(face) { return BOARDS[face] || BOARDS.A; }
  function sizeOf(face) { return boardOf(face).size; }
  // Taille d'une grille déjà tirée (16 cases → 4, 25 → 5)
  function gridSize(grid) {
    const s = Math.round(Math.sqrt(Array.isArray(grid) ? grid.length : 0));
    return s >= 3 ? s : SIZE;
  }

  // Lignes gagnantes d'une grille size × size : rangées, colonnes, 2 diagonales
  // (5 × 5 : 12 lignes, indices 0 à 24 ; 4 × 4 : 10 lignes, indices 0 à 15)
  const _lines = {};
  function linesOf(size = SIZE) {
    if (_lines[size]) return _lines[size];
    const lines = [];
    for (let r = 0; r < size; r++) lines.push([...Array(size)].map((_, c) => r * size + c));
    for (let c = 0; c < size; c++) lines.push([...Array(size)].map((_, r) => r * size + c));
    lines.push([...Array(size)].map((_, i) => i * size + i));
    lines.push([...Array(size)].map((_, i) => i * size + (size - 1 - i)));
    return (_lines[size] = lines);
  }
  const LINES = linesOf(SIZE);

  // ── Catégories ──

  // Catégories d'une face, avec leur couleur et le seuil « Avant X ? » remplacé
  function categories(face, pivot) {
    return (FACES[face] || FACES.A).map((c, i) => ({
      ...c,
      index: i,
      color: COLORS[i],
      label: c.label.replace('{pivot}', pivot || 2000),
      short: c.short.replace('{pivot}', pivot || 2000),
    }));
  }

  // Seuil de « Avant X ? » : l'année médiane du paquet, pour un vrai 50/50.
  // Une chanson de l'année X compte comme « pas avant ».
  function medianYear(songs) {
    const years = (songs || []).map(s => s?.year).filter(y => y > 0).sort((a, b) => a - b);
    if (!years.length) return 2000;
    const mid = Math.floor(years.length / 2);
    return years.length % 2 ? years[mid] : Math.round((years[mid - 1] + years[mid]) / 2);
  }

  // La catégorie peut-elle être posée pour cette chanson ? (Solo/Groupe a besoin du type d'artiste)
  function canAsk(cat, song) {
    if (!song) return false;
    if (cat.id === 'type') return song.type === 'solo' || song.type === 'groupe';
    if (cat.id === 'title') return !!song.title;
    if (cat.id === 'artist') return !!song.artist;
    if (cat.id === 'either') return !!(song.title || song.artist);
    return song.year > 0;
  }

  // Roulette au hasard pur : une catégorie parmi celles qu'on peut poser. Renvoie son index (ou -1).
  // (Gardée en secours ; la partie utilise le sac ci-dessous.)
  function spin(face, song, random = Math.random) {
    const ok = categories(face).filter(c => canAsk(c, song));
    if (!ok.length) return -1;
    return ok[Math.floor(random() * ok.length)].index;
  }

  // ── Roulette : le sac de billes ──
  // Le hasard pur fait des séries (la même couleur 3 fois de suite) et peut oublier une couleur longtemps.
  // On tire donc des billes dans un sac : bagPerCat billes de chaque catégorie, sans remise
  // (faces A, B et C : 5 × 5 = 25 billes ; face D : 4 × 4 = 16 billes). Après bagRefillAfter tirages
  // (10, ou 8 pour la face D), on remet toutes les billes : un peu de place au hasard, sans longues séries.
  // Pour changer le comportement, il suffit de modifier ces nombres dans BOARDS (plus haut) :
  //   bagPerCat = 1 et bagRefillAfter = nombre de catégories → chaque catégorie exactement une fois par tour ;
  //   bagRefillAfter = 1 → hasard pur.
  // Si la bille tirée ne peut pas être posée pour cette chanson (Solo/groupe d'un artiste inconnu),
  // on tire parmi les autres billes et celle-là reste dans le sac.
  const BAG_PER_CAT = BOARDS.A.bagPerCat;
  const BAG_REFILL_AFTER = BOARDS.A.bagRefillAfter;

  function newBag(face = 'A') {
    const nCats = (FACES[face] || FACES.A).length;
    const bag = [];
    for (let c = 0; c < nCats; c++) for (let k = 0; k < boardOf(face).bagPerCat; k++) bag.push(c);
    return bag;
  }

  // bag : billes restantes (numéros de catégorie) ; drawn : tirages depuis le dernier remplissage.
  // Renvoie { cat, bag, drawn } (cat = -1 si aucune catégorie ne peut être posée).
  function spinFromBag(face, song, bag, drawn, random = Math.random) {
    const cats = categories(face);
    let b = Array.isArray(bag) ? bag.filter(c => c >= 0 && c < cats.length) : [];
    let d = drawn || 0;
    if (!b.length || d >= boardOf(face).bagRefillAfter) { b = newBag(face); d = 0; }
    const okPos = b.map((c, i) => (canAsk(cats[c], song) ? i : -1)).filter(i => i >= 0);
    if (!okPos.length) {
      // Aucune bille utilisable (ne devrait pas arriver) : hasard pur, sac inchangé
      return { cat: spin(face, song, random), bag: b, drawn: d };
    }
    const pos = okPos[Math.floor(random() * okPos.length)];
    const cat = b[pos];
    b.splice(pos, 1);
    return { cat, bag: b, drawn: d + 1 };
  }

  // Bonne réponse, telle qu'on l'affiche à la révélation
  function answerText(cat, song, pivot) {
    if (!song) return '';
    switch (cat.id) {
      case 'type':   return song.type === 'groupe' ? 'Groupe' : song.type === 'solo' ? 'Solo' : '?';
      case 'before': return song.year < pivot ? 'Oui' : 'Non';
      case 'decade': return decadeLabel(decadeOf(song.year));
      case 'period': return periodOf(song.year) || '?';
      case 'title':  return song.title || '';
      case 'artist': return song.artist || '';
      case 'either': return [song.title, song.artist].filter(Boolean).join(' — ');
      default:       return String(song.year || '');
    }
  }

  // Aide au jugement : true / false, ou null quand ce sont les joueurs qui jugent (titre, artiste).
  // answer : 'Solo'|'Groupe'|'Oui'|'Non' pour les choix, un nombre pour les années et décennies.
  function checkAnswer(cat, song, pivot, answer) {
    if (!song || answer === undefined || answer === null || answer === '') return false;
    switch (cat.answer) {
      case 'choice': return norm(answer) === norm(answerText(cat, song, pivot));
      case 'decade': return Number(answer) === decadeOf(song.year);
      case 'year':   return Math.abs(Number(answer) - song.year) <= (cat.tolerance || 0);
      default:       return null;
    }
  }

  // Année exacte dans une catégorie « à N ans près » qui donne le bonus (retirer une croix)
  function isExactBonus(cat, song, answer) {
    return !!cat.exactBonus && Number(answer) === song?.year;
  }

  function decadeOf(year) { return Math.floor(year / 10) * 10; }

  function decadeLabel(decade) {
    if (!decade) return '?';
    // « Années ’70 » pour le XXe siècle seulement ; ailleurs, l'année complète (« Années 1780 », « Années 2000 »)
    return decade >= 1900 && decade < 2000 ? `Années ’${String(decade).slice(2)}` : `Années ${decade}`;
  }

  // Décennies proposées sur le téléphone : celles du paquet, de la plus ancienne à la plus récente
  function decadesOf(songs) {
    return [...new Set((songs || []).map(s => s?.year).filter(y => y > 0).map(decadeOf))].sort((a, b) => a - b);
  }

  function norm(s) {
    return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }

  // ── Grilles ──

  // Grille d'un joueur : un numéro de catégorie par case, autant de chaque, mélangés
  // (faces A, B et C : 25 cases, 5 de chaque catégorie 0 à 4 ; face D : 16 cases, 4 de chaque catégorie 0 à 3).
  // Jamais 3 cases de la même couleur collées à l'horizontale ou à la verticale (les diagonales sont
  // permises) : les couleurs restent bien réparties, et aucune ligne ne dépend d'une seule catégorie.
  function hasRun3(g, size = gridSize(g)) {
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const v = g[r * size + c];
        if (c + 2 < size && g[r * size + c + 1] === v && g[r * size + c + 2] === v) return true;       // horizontal
        if (r + 2 < size && g[(r + 1) * size + c] === v && g[(r + 2) * size + c] === v) return true;   // vertical
      }
    }
    return false;
  }

  function makeGrid(face = 'A', random = Math.random) {
    const size = sizeOf(face), cells = size * size;
    const nCats = (FACES[face] || FACES.A).length;
    const base = [];
    for (let c = 0; c < nCats; c++) for (let k = 0; k < cells / nCats; k++) base.push(c);
    for (let attempt = 0; attempt < 2000; attempt++) {
      const g = [...base];
      for (let i = g.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [g[i], g[j]] = [g[j], g[i]];
      }
      if (!hasRun3(g)) return g;
    }
    // Secours (pratiquement jamais) : carré latin, couleurs mélangées : aucune couleur répétée par ligne,
    // colonne ou diagonale (5 × 5 : décalage de 2 par rangée ; 4 × 4 : motif fixe)
    const perm = [...Array(nCats).keys()];
    for (let i = perm.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    const LATIN4 = [0, 1, 2, 3, 2, 3, 0, 1, 3, 2, 1, 0, 1, 0, 3, 2];
    return Array.from({ length: cells }, (_, i) =>
      perm[size === 4 ? LATIN4[i] : (Math.floor(i / size) * 2 + i % size) % size]);
  }

  // marks : { indexCase: true } (forme gardée dans Firebase) ou tableau de booléens
  function isMarked(marks, i) { return !!(marks && marks[i]); }

  // Le joueur peut-il cocher cette case ? Joker gagné : n'importe quelle case libre.
  function canMark(grid, marks, cell, catIndex, joker) {
    const cells = Array.isArray(grid) ? grid.length : CELLS;
    if (cell < 0 || cell >= cells || isMarked(marks, cell)) return false;
    return !!joker || grid?.[cell] === catIndex;
  }

  // Lignes complètes (tableaux d'indices). size : côté de la grille (5 par défaut, 4 pour la face D)
  function completedLines(marks, size = SIZE) {
    return linesOf(size).filter(line => line.every(i => isMarked(marks, i)));
  }

  function hasBingo(marks, size = SIZE) { return completedLines(marks, size).length > 0; }

  // Joueurs qui ont une ligne complète. players : { id: { grid, marks, ... } } (taille lue dans la grille)
  // Égalité (plusieurs gagnants à la même chanson) : la partie continue entre eux seuls.
  function winners(players, amongIds = null) {
    return Object.entries(players || {})
      .filter(([id, p]) => (!amongIds || amongIds.includes(id)) && hasBingo(p.marks, gridSize(p.grid)))
      .map(([id]) => id);
  }

  // Nombre de cases cochées
  function markCount(marks, size = SIZE) {
    let n = 0;
    for (let i = 0; i < size * size; i++) if (isMarked(marks, i)) n++;
    return n;
  }

  function lineCount(marks, size = SIZE) { return completedLines(marks, size).length; }

  // Lignes et cases cochées d'un joueur, à la taille de sa grille
  function playerLines(p) { return lineCount(p?.marks, gridSize(p?.grid)); }
  function playerMarks(p) { return markCount(p?.marks, gridSize(p?.grid)); }

  // ── Fin de partie ──
  // finalists : null (tout le monde joue) ou { idJoueur: lignes qu'il avait au moment de l'égalité }.
  // En cas d'égalité, seuls les finalistes continuent : le premier qui complète une NOUVELLE ligne gagne.

  function activeIds(players, finalists) {
    return finalists ? Object.keys(finalists).filter(id => players?.[id]) : Object.keys(players || {});
  }

  // Joueurs actifs qui ont une ligne de plus qu'au départ (0 ligne, ou celles de l'égalité)
  function pendingWinners(players, finalists) {
    return activeIds(players, finalists)
      .filter(id => playerLines(players[id]) > (finalists?.[id] || 0));
  }

  // Fin du paquet : les meilleurs parmi les actifs (lignes, puis cases cochées). Égalité = co-gagnants.
  function deckLeaders(players, finalists) {
    const ids = activeIds(players, finalists);
    const score = id => playerLines(players[id]) * 100 + playerMarks(players[id]);
    const best = Math.max(0, ...ids.map(score));
    return ids.filter(id => score(id) === best);
  }

  // Classement final : gagnants d'abord, puis lignes, puis cases cochées
  function ranking(players, winnerIds = []) {
    const w = new Set(winnerIds);
    return Object.values(players || {}).sort((a, b) =>
      (w.has(b.id) - w.has(a.id)) || (playerLines(b) - playerLines(a)) || (playerMarks(b) - playerMarks(a)));
  }

  // ── Joker ──
  // Modes : 'off' (jamais de joker) · 'solo' (seul le gagnant coche, n'importe quelle case) ·
  // 'all' (le gagnant coche n'importe quelle case ; les autres qui ont bon cochent dans la catégorie).
  const JOKER_MODES = ['off', 'solo', 'all'];
  const JOKER_MODE_NAMES = { off: 'désactivé', solo: 'seul le gagnant', all: 'gagnant + autres' };
  const JOKER_MODE_HINTS = {
    off: 'Pas de joker : chaque chanson se joue normalement.',
    solo: 'Joker : le plus rapide qui a bon coche n\'importe quelle case. Personne d\'autre ne coche.',
    all: 'Joker : le plus rapide qui a bon coche n\'importe quelle case. Les autres qui ont bon cochent une case de la catégorie.',
  };
  // Parties créées avant l'option : 'solo'
  function jokerModeOf(gs) { return JOKER_MODES.includes(gs?.jokerMode) ? gs.jokerMode : 'solo'; }

  // Environ 1 chanson sur N, jamais deux de suite, au moins un toutes les 1,5 × N chansons.
  // sinceLast : chansons jouées depuis le dernier joker (0 = la précédente en était un).
  function maxJokerGap(every) { return Math.max(2, Math.ceil(1.5 * every)); }

  function nextIsJoker(sinceLast, every, random = Math.random) {
    if (!every || every < 2) return false;
    if (sinceLast === 0) return false;                    // jamais deux de suite
    if (sinceLast + 1 >= maxJokerGap(every)) return true; // trop longtemps sans joker
    return random() < 1 / every;
  }

  // Gagnant d'un joker : le premier, dans l'ordre des « J'ai fini », qui a la bonne réponse.
  // finishOrder : [idJoueur…] ; correctIds : joueurs qui ont bon (jugés à la révélation)
  function jokerWinner(finishOrder, correctIds) {
    const ok = new Set(correctIds || []);
    return (finishOrder || []).find(id => ok.has(id)) || null;
  }

  // Ordre d'arrivée à partir de { idJoueur: heure du « J'ai fini » }
  function finishOrder(finishedAt) {
    return Object.entries(finishedAt || {}).sort(([, a], [, b]) => a - b).map(([id]) => id);
  }

  // ── État de partie (gardé dans Firebase, games/<code>) ──
  // L'écran de gestion (tablette ou laptop) est l'hôte mais n'est pas un joueur :
  // les joueurs, l'hôte compris, rejoignent avec leur téléphone.
  // songs : [{ id, title, artist, year, thumb, type: 'solo'|'groupe'|'' }]
  // hostDevice : identifiant de l'onglet qui a créé la partie. Le compte (hostUid) ne suffit pas :
  // l'admin connecté avec Google a le même compte sur tous ses appareils.
  // deckSel : { selection: [{ id, pct }], minYear, maxYear } — pour ajouter des chansons en fin de paquet
  function createState({ hostUid, hostDevice, songs, face, answerSec, jokerEvery, jokerMode = 'solo', musicStop = false, deckSel = null, max = 80 }) {
    const deck = (songs || []).slice(0, max);
    return {
      mode: 'bingo',
      status: 'lobby',
      hostUid,
      hostDevice: hostDevice || '',
      members: { [hostUid]: true },
      face: FACE_IDS.includes(face) ? face : 'A',
      answerSec: answerSec || 25,
      jokerEvery: jokerEvery || 10,
      jokerMode: JOKER_MODES.includes(jokerMode) ? jokerMode : 'solo',
      musicStop: !!musicStop,       // true : la musique s'arrête à la révélation ; false : elle continue
      pivot: medianYear(deck),      // seuil de « Avant X ? »
      songs: deck,
      songIndex: 0,
      jokerSince: 1,                // chansons depuis le dernier joker (1 = un joker est possible tout de suite)
      deckSel,
      gameNo: 1,                    // numéro de la partie (« Rejouer » l'augmente)
      createdAt: Date.now(),
    };
  }

  return {
    createState,
    SIZE, CELLS, COLORS, LINES, FACE_NAMES, FACE_IDS, CLASSICAL_FACE, BOARDS, boardOf, sizeOf, gridSize, linesOf,
    PERIODS, periodOf, periodRange,
    categories, medianYear, canAsk, spin, answerText,
    BAG_PER_CAT, BAG_REFILL_AFTER, newBag, spinFromBag, checkAnswer, isExactBonus,
    decadeOf, decadeLabel, decadesOf,
    makeGrid, hasRun3, isMarked, canMark, completedLines, hasBingo, winners, markCount, lineCount,
    playerLines, playerMarks,
    activeIds, pendingWinners, deckLeaders, ranking,
    JOKER_MODES, JOKER_MODE_NAMES, JOKER_MODE_HINTS, jokerModeOf,
    maxJokerGap, nextIsJoker, jokerWinner, finishOrder,
  };
})();
