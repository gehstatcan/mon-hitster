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

  const SIZE = 5;                 // grille 5 × 5
  const CELLS = SIZE * SIZE;

  // Une couleur par catégorie (même position dans les deux faces)
  const COLORS = ['#8b5cff', '#ff3d9a', '#2ec4b6', '#ffb020', '#3fa7ff'];

  // answer : 'choice' (deux boutons), 'year' (année), 'decade' (décennie), 'text' (saisie libre)
  // tolerance : écart accepté en années ; exactBonus : l'année exacte permet de retirer une croix
  const FACES = {
    A: [
      { id: 'type',   label: 'Solo ou groupe', short: 'Solo/Groupe', answer: 'choice', choices: ['Solo', 'Groupe'] },
      { id: 'before', label: 'Avant {pivot} ?', short: 'Avant {pivot}', answer: 'choice', choices: ['Oui', 'Non'] },
      { id: 'near4',  label: 'À 4 ans près',    short: '± 4 ans',  answer: 'year', tolerance: 4, exactBonus: true },
      { id: 'decade', label: 'Décennie',        short: 'Décennie', answer: 'decade' },
      { id: 'near2',  label: 'À 2 ans près',    short: '± 2 ans',  answer: 'year', tolerance: 2, exactBonus: true },
    ],
    B: [
      { id: 'title',  label: 'Titre de la chanson', short: 'Titre',    answer: 'text' },
      { id: 'exact',  label: 'Année exacte',        short: 'Année',    answer: 'year', tolerance: 0 },
      { id: 'artist', label: 'Artiste ou groupe',   short: 'Artiste',  answer: 'text' },
      { id: 'decade', label: 'Décennie',            short: 'Décennie', answer: 'decade' },
      { id: 'near3',  label: 'À 3 ans près',        short: '± 3 ans',  answer: 'year', tolerance: 3 },
    ],
  };

  const FACE_NAMES = { A: 'Face A : débutants', B: 'Face B : experts' };

  // Les 12 lignes gagnantes : 5 rangées, 5 colonnes, 2 diagonales (indices 0 à 24)
  const LINES = (() => {
    const lines = [];
    for (let r = 0; r < SIZE; r++) lines.push([...Array(SIZE)].map((_, c) => r * SIZE + c));
    for (let c = 0; c < SIZE; c++) lines.push([...Array(SIZE)].map((_, r) => r * SIZE + c));
    lines.push([...Array(SIZE)].map((_, i) => i * SIZE + i));
    lines.push([...Array(SIZE)].map((_, i) => i * SIZE + (SIZE - 1 - i)));
    return lines;
  })();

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
  // On tire donc des billes dans un sac : BAG_PER_CAT billes de chaque catégorie (5 × 5 = 25 billes),
  // sans remise. Après BAG_REFILL_AFTER tirages (10), on remet toutes les billes : un peu de place au hasard,
  // sans longues séries. Pour changer le comportement, il suffit de modifier ces deux nombres :
  //   BAG_PER_CAT = 1 et BAG_REFILL_AFTER = 5 → chaque catégorie exactement une fois tous les 5 tours ;
  //   BAG_REFILL_AFTER = 1 → hasard pur.
  // Si la bille tirée ne peut pas être posée pour cette chanson (Solo/groupe d'un artiste inconnu),
  // on tire parmi les autres billes et celle-là reste dans le sac.
  const BAG_PER_CAT = 5;
  const BAG_REFILL_AFTER = 10;

  function newBag() {
    const bag = [];
    for (let c = 0; c < COLORS.length; c++) for (let k = 0; k < BAG_PER_CAT; k++) bag.push(c);
    return bag;
  }

  // bag : billes restantes (numéros de catégorie) ; drawn : tirages depuis le dernier remplissage.
  // Renvoie { cat, bag, drawn } (cat = -1 si aucune catégorie ne peut être posée).
  function spinFromBag(face, song, bag, drawn, random = Math.random) {
    const cats = categories(face);
    let b = Array.isArray(bag) ? bag.filter(c => c >= 0 && c < COLORS.length) : [];
    let d = drawn || 0;
    if (!b.length || d >= BAG_REFILL_AFTER) { b = newBag(); d = 0; }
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
      case 'title':  return song.title || '';
      case 'artist': return song.artist || '';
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

  // Grille d'un joueur : 25 numéros de catégorie (0 à 4), 5 de chaque, mélangés.
  // Jamais 3 cases de la même couleur collées à l'horizontale ou à la verticale (les diagonales sont
  // permises) : les couleurs restent bien réparties, et aucune ligne ne dépend d'une seule catégorie.
  const SIDE = SIZE;
  function hasRun3(g) {
    for (let r = 0; r < SIDE; r++) {
      for (let c = 0; c < SIDE; c++) {
        const v = g[r * SIDE + c];
        if (c + 2 < SIDE && g[r * SIDE + c + 1] === v && g[r * SIDE + c + 2] === v) return true;       // horizontal
        if (r + 2 < SIDE && g[(r + 1) * SIDE + c] === v && g[(r + 2) * SIDE + c] === v) return true;   // vertical
      }
    }
    return false;
  }

  function makeGrid(random = Math.random) {
    const base = [];
    for (let c = 0; c < COLORS.length; c++) for (let k = 0; k < CELLS / COLORS.length; k++) base.push(c);
    for (let attempt = 0; attempt < 2000; attempt++) {
      const g = [...base];
      for (let i = g.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [g[i], g[j]] = [g[j], g[i]];
      }
      if (!hasRun3(g)) return g;
    }
    // Secours (pratiquement jamais) : carré latin, couleurs mélangées : aucune couleur répétée par ligne ou colonne
    const perm = [0, 1, 2, 3, 4];
    for (let i = perm.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
    return Array.from({ length: CELLS }, (_, i) => perm[(Math.floor(i / SIDE) * 2 + i % SIDE) % SIDE]);
  }

  // marks : { indexCase: true } (forme gardée dans Firebase) ou tableau de booléens
  function isMarked(marks, i) { return !!(marks && marks[i]); }

  // Le joueur peut-il cocher cette case ? Joker gagné : n'importe quelle case libre.
  function canMark(grid, marks, cell, catIndex, joker) {
    if (cell < 0 || cell >= CELLS || isMarked(marks, cell)) return false;
    return !!joker || grid?.[cell] === catIndex;
  }

  // Lignes complètes (tableaux d'indices)
  function completedLines(marks) {
    return LINES.filter(line => line.every(i => isMarked(marks, i)));
  }

  function hasBingo(marks) { return completedLines(marks).length > 0; }

  // Joueurs qui ont une ligne complète. players : { id: { marks, ... } }
  // Égalité (plusieurs gagnants à la même chanson) : la partie continue entre eux seuls.
  function winners(players, amongIds = null) {
    return Object.entries(players || {})
      .filter(([id, p]) => (!amongIds || amongIds.includes(id)) && hasBingo(p.marks))
      .map(([id]) => id);
  }

  // Nombre de cases cochées
  function markCount(marks) {
    let n = 0;
    for (let i = 0; i < CELLS; i++) if (isMarked(marks, i)) n++;
    return n;
  }

  function lineCount(marks) { return completedLines(marks).length; }

  // ── Fin de partie ──
  // finalists : null (tout le monde joue) ou { idJoueur: lignes qu'il avait au moment de l'égalité }.
  // En cas d'égalité, seuls les finalistes continuent : le premier qui complète une NOUVELLE ligne gagne.

  function activeIds(players, finalists) {
    return finalists ? Object.keys(finalists).filter(id => players?.[id]) : Object.keys(players || {});
  }

  // Joueurs actifs qui ont une ligne de plus qu'au départ (0 ligne, ou celles de l'égalité)
  function pendingWinners(players, finalists) {
    return activeIds(players, finalists)
      .filter(id => lineCount(players[id].marks) > (finalists?.[id] || 0));
  }

  // Fin du paquet : les meilleurs parmi les actifs (lignes, puis cases cochées). Égalité = co-gagnants.
  function deckLeaders(players, finalists) {
    const ids = activeIds(players, finalists);
    const score = id => lineCount(players[id].marks) * 100 + markCount(players[id].marks);
    const best = Math.max(0, ...ids.map(score));
    return ids.filter(id => score(id) === best);
  }

  // Classement final : gagnants d'abord, puis lignes, puis cases cochées
  function ranking(players, winnerIds = []) {
    const w = new Set(winnerIds);
    return Object.values(players || {}).sort((a, b) =>
      (w.has(b.id) - w.has(a.id)) || (lineCount(b.marks) - lineCount(a.marks)) || (markCount(b.marks) - markCount(a.marks)));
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
      face: face === 'B' ? 'B' : 'A',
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
    SIZE, CELLS, COLORS, LINES, FACE_NAMES,
    categories, medianYear, canAsk, spin, answerText,
    BAG_PER_CAT, BAG_REFILL_AFTER, newBag, spinFromBag, checkAnswer, isExactBonus,
    decadeOf, decadeLabel, decadesOf,
    makeGrid, hasRun3, isMarked, canMark, completedLines, hasBingo, winners, markCount, lineCount,
    activeIds, pendingWinners, deckLeaders, ranking,
    JOKER_MODES, JOKER_MODE_NAMES, JOKER_MODE_HINTS, jokerModeOf,
    maxJokerGap, nextIsJoker, jokerWinner, finishOrder,
  };
})();
