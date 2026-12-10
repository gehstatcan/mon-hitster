// ─────────────────────────────────────────────────────────────
//  GAME LOGIC (pure, no DOM)
// ─────────────────────────────────────────────────────────────

const Game = (() => {

  const PLAYER_COLORS = ['#e8ff47','#47ffe8','#ff4778','#ff8c47','#b847ff','#47b8ff'];
  // Plus vieille année acceptée dans la banque (musique classique : année de composition)
  const MIN_YEAR = 1500;

  // Code de partie facile à retenir : consonnes et voyelles en alternance (ex. BALU, KOMIR).
  // 4 lettres → 17 × 5 × 17 × 5 = 7 225 codes ; 5 lettres → 122 825.
  // app.js vérifie qu'il n'est pas déjà pris (et passe à 5 lettres si besoin).
  const CODE_CONSONANTS = 'BCDFGHJKLMNPRSTVZ';   // sans Q, W, X, Y (moins clairs à l'oral)
  const CODE_VOWELS = 'AEIOU';
  const CODE_BLOCKLIST = ['PUTE', 'BITE', 'PEDE', 'NAZI', 'CACA', 'PIPI', 'ZIZI', 'ZOBI', 'CUCU'];

  function makeCode(length = 4) {
    const pick = s => s[Math.floor(Math.random() * s.length)];
    let code;
    do {
      code = '';
      for (let i = 0; i < length; i++) code += pick(i % 2 === 0 ? CODE_CONSONANTS : CODE_VOWELS);
    } while (CODE_BLOCKLIST.some(w => code.includes(w)));
    return code;
  }

  function makePlayerId() {
    return Math.random().toString(36).slice(2, 10);
  }

  // Build initial game state stored in Firebase
  // hostUid : identifiant Firebase de l'hôte. Les règles de la base n'autorisent
  // à modifier la partie que l'hôte et les membres (members/<uid> = true).
  // Année de départ (la même pour tous) : tirée parmi les années des chansons de la partie,
  // en favorisant le milieu. On trie les années et on prend la position donnée par la
  // moyenne de 3 tirages au hasard (courbe en cloche centrée sur la médiane).
  function pickAnchorYear(songs, random = Math.random) {
    const years = (songs || []).map(s => s?.year).filter(y => y > 0).sort((a, b) => a - b);
    if (!years.length) {
      // Pas d'années connues : ancien comportement (1979 → année courante − 10)
      const maxYear = new Date().getFullYear() - 10;
      return 1979 + Math.floor(random() * (maxYear - 1979 + 1));
    }
    const t = (random() + random() + random()) / 3;
    return years[Math.min(years.length - 1, Math.floor(t * years.length))];
  }

  function createGameState({ hostId, hostUid, hostName, winScore, songs, showInfo, showVideo, listenSec }) {
    const anchorYear = pickAnchorYear(songs.slice(0, 80));
    return {
      status: 'lobby',
      hostUid: hostUid || '',
      members: hostUid ? { [hostUid]: true } : {},
      phase: 'normal',        // normal | final_round | overtime
      winScore,
      anchorYear,
      showInfo: showInfo !== false,
      showVideo: showVideo !== false,
      listenSec: listenSec || 30,
      finalRoundTarget: 0,   // 0 = pas de tour final ; >0 = turnsPlayed que tous doivent atteindre
      songs: songs.slice(0, 80),
      songIndex: 0,
      currentPlayerIndex: 0,
      turn: 1,
      players: {
        [hostId]: {
          id: hostId,
          uid: hostUid || '',
          name: hostName,
          color: PLAYER_COLORS[0],
          score: 0,
          turnsPlayed: 0,
          timeline: [{ year: anchorYear, isAnchor: true }],
          joinedAt: Date.now(),
          isHost: true,
          eliminated: false,
        }
      },
      createdAt: Date.now(),
    };
  }

  // Bingo (state.mode === 'bingo') : pas de ligne du temps ; la grille est donnée au lancement.
  // Une partie de bingo peut n'avoir encore aucun joueur (l'écran de gestion n'en est pas un).
  function addPlayer(state, playerId, name, uid) {
    const players = state.players || {};
    const count = Object.keys(players).length;
    const player = {
      id: playerId,
      uid: uid || '',
      name,
      color: PLAYER_COLORS[count % PLAYER_COLORS.length],
      score: 0,
      joinedAt: Date.now(),
      isHost: false,
      eliminated: false,
    };
    if (state.mode !== 'bingo') {
      player.turnsPlayed = 0;
      player.timeline = [{ year: state.anchorYear, isAnchor: true }];
    }
    return { ...state, players: { ...players, [playerId]: player } };
  }

  // Ordre de jeu : le rang tiré au sort au lancement (order), sinon l'ordre d'arrivée
  function byTurnOrder(a, b) {
    const ka = a.order ?? a.joinedAt, kb = b.order ?? b.joinedAt;
    return ka - kb;
  }

  // Tire au sort l'ordre de jeu : { idJoueur: rang (0, 1, 2…) }
  function randomTurnOrder(players, random = Math.random) {
    const ids = Object.keys(players);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return Object.fromEntries(ids.map((id, rank) => [id, rank]));
  }

  // Tous les joueurs triés dans l'ordre de jeu
  function getPlayerOrder(state) {
    return Object.values(state.players)
      .sort(byTurnOrder)
      .map(p => p.id);
  }

  // Joueurs encore en jeu (non éliminés)
  function getActiveOrder(state) {
    return Object.values(state.players)
      .filter(p => !p.eliminated)
      .sort(byTurnOrder)
      .map(p => p.id);
  }

  function getCurrentPlayerId(state) {
    const order = getActiveOrder(state);
    if (!order.length) return null;
    return order[state.currentPlayerIndex % order.length];
  }

  function getCurrentSong(state) {
    return state.songs[state.songIndex] || null;
  }

  function checkPlacement(timeline, song, position) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    const year = song.year;
    const prev = sorted[position - 1];
    const next = sorted[position];
    return (!prev || prev.year <= year) && (!next || next.year >= year);
  }

  // Apply a turn result → returns updated state
  function applyResult(state, playerId, song, correct) {
    const player = state.players[playerId];
    const newTimeline = correct
      ? [...(player.timeline || []), { id: song.id, title: song.title, artist: song.artist, year: song.year }]
      : player.timeline || [];

    const newScore = player.score + (correct ? 1 : 0);
    const newTurnsPlayed = (player.turnsPlayed || 0) + 1;

    let updatedPlayers = {
      ...state.players,
      [playerId]: { ...player, score: newScore, timeline: newTimeline, turnsPlayed: newTurnsPlayed },
    };

    let finalRoundTarget = state.finalRoundTarget || 0;
    let phase = state.phase || 'normal';
    let status = state.status;
    let winnerId = state.winnerId || null;

    // Déclencher le tour final quand quelqu'un atteint winScore
    if (newScore >= state.winScore && finalRoundTarget === 0) {
      finalRoundTarget = newTurnsPlayed;
      phase = 'final_round';
    }

    // Vérifier si tous les joueurs actifs ont atteint le tour cible
    if (finalRoundTarget > 0) {
      const activePlayers = Object.values(updatedPlayers).filter(p => !p.eliminated);
      const allReached = activePlayers.every(p => (p.turnsPlayed || 0) >= finalRoundTarget);

      if (allReached) {
        const maxScore = Math.max(...activePlayers.map(p => p.score));
        const leaders = activePlayers.filter(p => p.score === maxScore);

        if (maxScore >= state.winScore) {
          if (leaders.length === 1) {
            // Vainqueur clair
            status = 'finished';
            winnerId = leaders[0].id;
            finalRoundTarget = 0;
            phase = 'normal';
          } else {
            // Ex-aequo : éliminer les retardataires, prolongation
            updatedPlayers = Object.fromEntries(
              Object.entries(updatedPlayers).map(([id, p]) => [
                id,
                { ...p, eliminated: p.eliminated || p.score < maxScore },
              ])
            );
            finalRoundTarget = finalRoundTarget + 1;
            phase = 'overtime';
          }
        }
      }
    }

    // Trouver le prochain joueur actif dans l'ordre complet
    const fullOrder = Object.values(updatedPlayers)
      .sort(byTurnOrder)
      .map(p => p.id);
    const currentPosInFull = fullOrder.indexOf(playerId);
    let nextPlayerId = null;
    for (let i = 1; i <= fullOrder.length; i++) {
      const candidate = fullOrder[(currentPosInFull + i) % fullOrder.length];
      if (!updatedPlayers[candidate]?.eliminated) {
        nextPlayerId = candidate;
        break;
      }
    }
    const newActiveOrder = Object.values(updatedPlayers)
      .filter(p => !p.eliminated)
      .sort(byTurnOrder)
      .map(p => p.id);
    const nextIndex = nextPlayerId ? Math.max(0, newActiveOrder.indexOf(nextPlayerId)) : 0;

    return {
      ...state,
      songIndex: state.songIndex + 1,
      currentPlayerIndex: nextIndex,
      turn: state.turn + 1,
      status,
      winnerId,
      finalRoundTarget,
      phase,
      players: updatedPlayers,
    };
  }

  function getScoresSorted(state) {
    return Object.values(state.players)
      .sort((a, b) => b.score - a.score);
  }

  // ── Paquet de cartes à partir de la banque ────────────────

  const DAY_MS = 24 * 3600 * 1000;
  const HISTORY_DAYS = 30;          // une chanson jouée retrouve sa chance normale en 30 jours
  const HISTORY_RESET_SHARE = 0.75; // 75 % des chansons disponibles jouées → historique remis à zéro
  const MIN_WEIGHT = 0.1;           // chance juste après avoir été jouée (10 % de la normale)

  function _norm(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Titre et artiste « propres » d'une fiche de banque :
  // ceux trouvés sur MusicBrainz, sinon ceux de notre nettoyage, sinon le titre YouTube.
  function displayInfo(entry) {
    const split = s => {
      const i = String(s || '').indexOf(' — ');
      return i > 0 ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() } : null;
    };
    const q = split(entry.query);
    const mb = split(entry.mbMatch);
    let title = mb?.title || q?.title || entry.title || '';
    // Single double « Hey Jude / Revolution » : garder la partie qui correspond au titre cherché
    if (mb && q && title.includes(' / ')) {
      const part = title.split(/\s+\/\s+/).find(p => _norm(p) === _norm(q.title));
      title = part || q.title;
    }
    // Titre et artiste corrigés à la main (import) : ils passent avant tout le reste
    return {
      title: entry.fixTitle || title,
      artist: entry.fixArtist || mb?.artist || q?.artist || entry.artist || '',
    };
  }

  // Chance d'être tirée selon l'historique (1 = normale)
  function historyWeight(playedAt, now, resetAt) {
    if (!playedAt || playedAt <= resetAt) return 1;
    const days = (now - playedAt) / DAY_MS;
    return Math.min(1, MIN_WEIGHT + (1 - MIN_WEIGHT) * days / HISTORY_DAYS);
  }

  // Tirage pondéré sans remise (méthode d'Efraimidis-Spirakis)
  function _weightedSample(ids, weightOf, k, random) {
    return ids
      .map(id => ({ id, key: Math.pow(random(), 1 / Math.max(weightOf(id), 1e-6)) }))
      .sort((a, b) => b.key - a.key)
      .slice(0, k)
      .map(x => x.id);
  }

  // Part réelle de chaque liste cochée (fractions dont la somme fait 1), d'après les % saisis :
  // les listes sans % se partagent à parts égales ce qui reste sous 100 % (rien si le total
  // atteint déjà 100 %), puis tout est ajusté en proportion. null si aucun % n'est saisi.
  //   selection : [{ id, pct: nombre ou null }]
  function pctShares(selection) {
    if (!selection.some(p => p.pct > 0)) return null;
    const filled = selection.filter(p => p.pct > 0).reduce((s, p) => s + p.pct, 0);
    const empty = selection.filter(p => !(p.pct > 0)).length;
    const share = empty ? Math.max(0, 100 - filled) / empty : 0;
    const pcts = selection.map(p => (p.pct > 0 ? p.pct : share));
    const totalPct = pcts.reduce((s, x) => s + x, 0) || 1;
    return pcts.map(x => x / totalPct);
  }

  // Part prévue de chaque liste cochée quand aucun % n'est saisi (fractions dont la somme fait 1).
  // Le tirage se fait alors parmi toutes les chansons jouables des listes cochées (voir buildDeck) :
  // une liste pèse son nombre de chansons ; une chanson présente dans plusieurs listes compte
  // pour une part égale dans chacune. null si aucune chanson. (Estimation : l'historique favorise
  // en plus les chansons peu jouées.)
  function poolShares(songsById, selection, minYear, maxYear) {
    const ids = selection.map(s => s.id);
    const listsOf = {};   // clé de chanson → listes cochées qui la contiennent
    for (const e of Object.values(songsById || {})) {
      if (!_isPlayable(e, minYear, maxYear)) continue;
      const lists = ids.filter(id => e.playlists?.[id]);
      if (!lists.length) continue;
      const set = (listsOf[songKey(e)] ||= new Set());
      lists.forEach(id => set.add(id));
    }
    const keys = Object.keys(listsOf);
    if (!keys.length) return null;
    const weight = Object.fromEntries(ids.map(id => [id, 0]));
    for (const key of keys) {
      const lists = listsOf[key];
      lists.forEach(id => { weight[id] += 1 / lists.size; });
    }
    return ids.map(id => weight[id] / keys.length);
  }

  // Prépare le paquet d'une partie.
  //   songsById      : /songs (fiches de banque)
  //   selection      : [{ id: idListe, pct: nombre ou null }]
  //   minYear/maxYear: plage d'années
  //   history        : /history { idVidéo: date de dernière partie }, historyResetAt : date de remise à zéro
  // Renvoie { songs, available, historyReset }
  function buildDeck({ songsById, selection, minYear, maxYear, history = {}, historyResetAt = 0,
                       now = Date.now(), max = 80, random = Math.random }) {
    // 1. Chansons jouables de chaque liste cochée, regroupées par chanson :
    //    plusieurs vidéos d'une même chanson ne donnent qu'une seule carte possible.
    //    (Dans la suite, on manipule des « clés de chanson », pas des vidéos.)
    const videosOf = {};   // clé de chanson → vidéos jouables dans la sélection
    const pools = selection.map(sel => {
      const keys = new Set();
      for (const [id, e] of Object.entries(songsById || {})) {
        if (!e.playlists?.[sel.id] || !_isPlayable(e, minYear, maxYear)) continue;
        const key = songKey(e);
        keys.add(key);
        (videosOf[key] ||= new Set()).add(id);
      }
      return { ...sel, ids: [...keys] };
    });
    const union = Object.keys(videosOf);
    if (!union.length) return { songs: [], available: 0, historyReset: false };

    // Historique d'une chanson = la partie la plus récente parmi ses vidéos
    const playedAt = {};
    for (const key of union) {
      playedAt[key] = Math.max(0, ...[...videosOf[key]].map(id => history[id] || 0));
    }

    // 2. Historique : 75 % ou plus des chansons disponibles jouées récemment → remise à zéro
    const recent = union.filter(key => {
      const t = playedAt[key];
      return t && t > historyResetAt && now - t < HISTORY_DAYS * DAY_MS;
    }).length;
    const historyReset = recent / union.length >= HISTORY_RESET_SHARE;
    const weightOf = key => historyReset ? 1 : historyWeight(playedAt[key], now, historyResetAt);

    // 3. Répartition entre les listes
    let chosen;
    const fractions = pctShares(pools);
    if (!fractions) {
      // Aucun % : tirage parmi toutes les chansons cochées
      chosen = _weightedSample(union, weightOf, Math.min(max, union.length), random);
    } else {
      // Part de chaque liste : voir pctShares
      // Nombre total qui respecte les proportions sans dépasser la taille de chaque liste
      let total = Math.min(max, union.length);
      pools.forEach((p, i) => { if (fractions[i] > 0) total = Math.min(total, Math.floor(p.ids.length / fractions[i])); });
      total = Math.max(1, total);

      const taken = new Set();
      chosen = [];
      pools.forEach((p, i) => {
        const want = Math.round(total * fractions[i]);
        if (!want) return;
        const free = p.ids.filter(id => !taken.has(id));   // une chanson dans 2 listes ne sort qu'une fois
        for (const id of _weightedSample(free, weightOf, want, random)) { taken.add(id); chosen.push(id); }
      });
    }

    // 4. Cartes, mélangées (une vidéo au hasard pour chaque chanson retenue)
    const songs = chosen.map(key => {
      const videos = [...videosOf[key]];
      const id = videos[Math.floor(random() * videos.length)];
      const e = songsById[id];
      const { title, artist } = displayInfo(e);
      return { id, title, artist, year: e.year, thumb: e.thumb || '' };
    });
    for (let i = songs.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [songs[i], songs[j]] = [songs[j], songs[i]];
    }
    return { songs, available: union.length, historyReset };
  }

  // ── Import de corrections d'années (Bibliothèque) ──
  // Deux formes de ligne :
  //   « identifiant ou lien YouTube ; année ; commentaire »
  //   « identifiant ou lien YouTube ; année ; solo|groupe|- ; titre — artiste » (corrige aussi le type,
  //     le titre et l'artiste de la chanson ; « - » ou vide = type inchangé)
  // Séparateurs acceptés : ; , ou tabulation. Un « ? » après l'année = incertain (décoché par défaut).
  // Lignes vides et lignes commençant par # : ignorées.
  // Renvoie [{ line, id, year, uncertain, type, title, artist, comment, error }]
  function parseYearCorrections(text) {
    const maxYear = new Date().getFullYear();
    return String(text || '').split(/\r?\n/).map((raw, i) => ({ raw: raw.trim(), line: i + 1 }))
      .filter(l => l.raw && !l.raw.startsWith('#'))
      .map(({ raw, line }) => {
        const [first = '', second = '', ...rest] = raw.split(/\s*[;\t,]\s*/);
        const fromUrl = first.match(/(?:[?&]v=|youtu\.be\/|\/embed\/)([A-Za-z0-9_-]{11})/);
        const id = fromUrl ? fromUrl[1] : first.trim();
        const m = second.match(/^(\d{3,4})\s*(\?)?$/);
        const item = { line, id, year: m ? +m[1] : 0, uncertain: !!m?.[2], type: '', title: '', artist: '', comment: '', error: '' };
        // Forme longue : 3e colonne solo / groupe / - / vide, suivie de « titre — artiste »
        if (rest.length >= 2 && /^(solo|groupe|-)?$/i.test(rest[0])) {
          const t = rest[0].toLowerCase();
          item.type = t === 'solo' || t === 'groupe' ? t : '';
          const names = rest.slice(1).join(', ').trim();
          const sep = names.indexOf(' — ');
          if (sep > 0) {
            item.title = names.slice(0, sep).trim().slice(0, 300);
            item.artist = names.slice(sep + 3).trim().slice(0, 200);
          } else {
            item.comment = names;
          }
        } else {
          item.comment = rest.join(', ').trim();
        }
        if (!/^[A-Za-z0-9_-]{11}$/.test(id)) item.error = 'identifiant de vidéo invalide';
        else if (!m) item.error = 'année manquante ou invalide';
        else if (item.year < MIN_YEAR || item.year > maxYear) item.error = `année hors limites (${MIN_YEAR}-${maxYear})`;
        return item;
      });
  }

  // ── Année à vérifier ──
  // Indices qu'une réédition a été retenue à la place de l'original. Calculé à l'affichage,
  // à partir des infos déjà dans la banque (aucune requête). Renvoie la raison, ou ''.
  // Ne s'applique pas aux corrections manuelles ni aux années déjà confirmées (verified).
  const OTHER_VERSION = /\b(\d+\s*(st|nd|rd|th|e|ème)?\s*anniversary|anniversary|anniversaire|remaster(ed)?|remasteris[ée]e?|symphonic|symphonique|re-?record(ed|ing)?|réenregistr\w*|deluxe|edition|édition|version|fn50|unplugged|acoustic)\b/i;
  const COMPILATION = /\b(greatest hits|best of|the best|collection|essential|anthology|anthologie|platinum|ultimate|definitive|intégrale|meilleurs succès|plus grands succès)\b/i;

  function yearWarning(e) {
    if (!e || !e.year || e.source === 'manual' || e.verified) return '';
    if (e.uploadYear && e.year > e.uploadYear) {
      return `sortie postérieure à la vidéo (mise en ligne en ${e.uploadYear})`;
    }
    if (e.mbKind === 'date approximative') return 'date approximative (aucune sortie précise trouvée)';
    const release = `${e.mbRelease || ''} ${e.mbMatch || ''}`;
    const other = release.match(OTHER_VERSION);
    if (other) return `la sortie retenue semble être une autre version (« ${other[0]} »)`;
    if (COMPILATION.test(e.mbRelease || '')) return 'la sortie retenue ressemble à une compilation';
    return '';
  }

  function _isPlayable(e, minYear, maxYear) {
    return !e.excluded && !e.unplayable && e.year >= minYear && e.year <= maxYear;   // unplayable : vidéo non lisible
  }

  // Identité d'une chanson, indépendante de la vidéo : artiste principal + titre propre,
  // simplifiés. « Hey Jude » en clip et en version paroles → même clé.
  // L'artiste évite de confondre deux chansons du même titre (Hello d'Adele / de Lionel Richie).
  function songKey(entry) {
    const { title, artist } = displayInfo(entry);
    const mainArtist = String(artist).split(/\s+(?:feat\.?|ft\.?|featuring|&|and|et|x|avec)\s+|,|\//i)[0];
    const cleanTitle = String(title).replace(/[\(\[][^\)\]]*[\)\]]/g, ' ');
    return _norm(mainArtist) + '|' + _norm(cleanTitle);
  }

  // ── Artistes : solo ou groupe (catégorie du bingo) ──

  // Clé d'un artiste dans /artists : nom simplifié. « Céline Dion » → « celine-dion »
  function artistKey(name) {
    return _norm(name).replace(/ /g, '-').slice(0, 100);
  }

  // Plusieurs artistes crédités ? (« Daft Punk & Pharrell », « Ginette Reno et Johnny Farago »,
  // « X feat. Y ») → compte comme un groupe, comme dans la règle officielle.
  function isCollaboration(name) {
    return /\s(?:&|\+|feat\.?|ft\.?|featuring|and|et|avec|x|vs\.?)\s|,\s|\s\/\s/i.test(String(name || ''));
  }

  // Artiste d'une chanson et son type : 'solo', 'groupe' ou '' (inconnu).
  // source : 'manual' (corrigé par l'admin), 'mb' (MusicBrainz), 'collab' (déduit du nom) ou ''.
  // Une correction manuelle l'emporte toujours, même sur une collaboration.
  // Un type donné à la chanson elle-même (source 'song') passe avant celui de l'artiste :
  // Mozart est seul, mais sa symphonie est jouée par un orchestre.
  function artistInfo(entry, artistsByKey) {
    const name = displayInfo(entry).artist;
    const key = artistKey(name);
    const rec = key ? (artistsByKey || {})[key] : null;
    if (entry?.type === 'solo' || entry?.type === 'groupe') return { name, key, type: entry.type, source: 'song', rec };
    if (rec?.source === 'manual' && rec.type) return { name, key, type: rec.type, source: 'manual', rec };
    if (isCollaboration(name)) return { name, key, type: 'groupe', source: 'collab', rec };
    if (rec?.type) return { name, key, type: rec.type, source: rec.source, rec };
    return { name, key, type: '', source: '', rec };
  }

  // Nombre de chansons jouables (une seule fois par chanson) pour une sélection et une plage d'années
  function countAvailable(songsById, playlistIds, minYear, maxYear) {
    const set = new Set(playlistIds);
    const keys = new Set();
    for (const e of Object.values(songsById || {})) {
      if (_isPlayable(e, minYear, maxYear) && Object.keys(e.playlists || {}).some(id => set.has(id))) {
        keys.add(songKey(e));
      }
    }
    return keys.size;
  }

  return {
    makeCode,
    makePlayerId,
    createGameState,
    addPlayer,
    getPlayerOrder,
    randomTurnOrder,
    pickAnchorYear,
    yearWarning,
    parseYearCorrections,
    MIN_YEAR,
    getActiveOrder,
    getCurrentPlayerId,
    getCurrentSong,
    checkPlacement,
    applyResult,
    getScoresSorted,
    buildDeck,
    pctShares,
    poolShares,
    countAvailable,
    displayInfo,
    songKey,
    artistKey,
    isCollaboration,
    artistInfo,
    historyWeight,
    PLAYER_COLORS,
  };
})();
