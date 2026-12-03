// ─────────────────────────────────────────────────────────────
//  APP CONTROLLER
//  Gère la navigation, Firebase Realtime DB, et le rendu UI
// ─────────────────────────────────────────────────────────────

const App = (() => {

  let state = {
    myId: null,
    gameCode: null,
    gameRef: null,
    gameState: null,
    unsubscribe: null,
    resultTimer: null,
    accessToken: null,
    winScore: 10,
    localMode: false,
    localSettings: null,
  };

  // ── Helpers ────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }

  // Format d'une clé API Google : « AIza » + 35 caractères (39 au total)
  function isValidApiKey(key) {
    return /^AIza[0-9A-Za-z_-]{35}$/.test(key || '');
  }
  const API_KEY_ERROR = 'Clé API YouTube invalide : elle commence par « AIza » et fait 39 caractères';

  // Nom du joueur retenu sur l'appareil (pré-rempli dans « Créer » et « Rejoindre »)
  const PLAYER_NAME_KEY = 'hitster_player_name';
  // Mode de jeu de la dernière partie créée : 'multi' (Chacun son écran) ou 'local' (Même écran)
  const GAME_MODE_KEY = 'hitster_game_mode';
  // Noms des joueurs de la dernière partie « Même écran » (pré-remplis la fois suivante)
  const LOCAL_PLAYERS_KEY = 'hitster_local_players';

  // Grand écran (laptop, tablette à l'horizontale), dans les deux modes : tous les joueurs
  // en rangées fixes, zone d'action au-dessus du joueur en cours (voir _renderLocalRows)
  function _isBoardWide() {
    return !!state.gameState && window.matchMedia('(min-width: 1000px)').matches;
  }

  // « Chacun son écran » : la musique joue toujours sur l'appareil qui a créé la partie
  // (le grand écran branché au haut-parleur), jamais sur les téléphones.
  function _isMusicDevice(gs = state.gameState) {
    return !state.localMode && !!gs?.hostUid && gs.hostUid === getUid();
  }

  function _rememberName(name) {
    if (name) localStorage.setItem(PLAYER_NAME_KEY, name);
  }

  // Champ de nom oublié : rouge, secousse, curseur dedans
  function _flagMissingName(inputId) {
    const input = $(inputId);
    toast('Entre ton nom', 'error');
    if (!input) return;
    input.classList.remove('field-error');
    void input.offsetWidth;            // relance l'animation si on clique plusieurs fois
    input.classList.add('field-error');
    input.focus();
  }

  function go(screen) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    $('screen-' + screen).classList.add('active');
  }

  let _toastContainer = null;
  function _getToastContainer() {
    if (!_toastContainer) {
      _toastContainer = document.createElement('div');
      _toastContainer.style.cssText = `position:fixed;bottom:calc(env(safe-area-inset-bottom,0px) + 20px);left:50%;transform:translateX(-50%);
        display:flex;flex-direction:column-reverse;gap:8px;align-items:center;z-index:9999;pointer-events:none;`;
      document.body.appendChild(_toastContainer);
    }
    return _toastContainer;
  }

  function toast(msg, type = 'info') {
    const t = document.createElement('div');
    t.style.cssText = `background:${type === 'error' ? 'var(--danger-bg)' : 'var(--surface2)'};
      color:${type === 'error' ? 'var(--danger)' : 'var(--text)'};
      border:1px solid ${type === 'error' ? 'var(--danger)' : 'var(--border-strong)'};
      box-shadow:0 8px 24px rgba(0,0,0,0.4);
      border-radius:var(--radius-sm);padding:10px 18px;font-size:14px;font-weight:600;
      white-space:nowrap;max-width:90vw;overflow:hidden;text-overflow:ellipsis;`;
    t.textContent = msg;
    _getToastContainer().appendChild(t);
    setTimeout(() => t.remove(), type === 'error' ? 10000 : 2800);
  }

  // ── Init ───────────────────────────────────────────────────
  function init() {
    _loadYouTubeApi();   // lecteur YouTube piloté (détection des vidéos non disponibles)

    // Connexion anonyme à Firebase dès l'ouverture de l'app
    initFirebase().then(ok => {
      if (!ok) toast("Erreur de connexion au serveur", "error");
      _renderHomeAdmin();   // bouton « Connexion admin » ou « 📚 Bibliothèque »
    });

    state.myId = sessionStorage.getItem('hitster_id') || Game.makePlayerId();
    sessionStorage.setItem('hitster_id', state.myId);

    // Nom retenu de la dernière fois
    const savedName = localStorage.getItem(PLAYER_NAME_KEY) || '';
    if (savedName) {
      $('host-name').value = savedName;
      $('join-name').value = savedName;
    }

    // Clé API mémorisée par erreur (ex. l'adresse du site) : on l'oublie
    const savedKey = localStorage.getItem('hitster_apikey') || '';
    if (savedKey && !isValidApiKey(savedKey)) localStorage.removeItem('hitster_apikey');

    // Mettre à jour le label et le bouton selon le mode choisi
    document.querySelectorAll('input[name="game-mode"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const isLocal = radio.value === 'local' && radio.checked;
        $('host-name-label').textContent = isLocal ? 'Ton nom (1er joueur)' : 'Ton nom';
        $('create-btn').textContent = isLocal ? 'Configurer les joueurs →' : 'Créer et inviter ↗';
      });
    });

    // Mode de jeu de la dernière partie créée (« Chacun son écran » ou « Même écran »)
    const savedMode = localStorage.getItem(GAME_MODE_KEY);
    const modeRadio = document.querySelector(`input[name="game-mode"][value="${savedMode}"]`);
    if (modeRadio) {
      modeRadio.checked = true;
      modeRadio.dispatchEvent(new Event('change'));   // met à jour l'étiquette et le bouton
    }

    // Check for OAuth token in URL hash
    const token = YouTube.getTokenFromHash();
    if (token) {
      state.accessToken = token;
      window.history.replaceState(null, '', window.location.pathname);
      toast('Connexion Google réussie !');
    }

    // Check for game code in URL ?game=XXXX
    const params = new URLSearchParams(window.location.search);
    const code = params.get('game');
    if (code) {
      window.history.replaceState(null, '', window.location.pathname);
      showJoin(code.toUpperCase());
    }

  }

  // ── Navigation ─────────────────────────────────────────────

  function showJoin(prefillCode = '') {
    go('join');
    if (prefillCode) $('join-code').value = prefillCode;
  }

  function stepWin(delta) {
    state.winScore = Math.max(3, Math.min(20, state.winScore + delta));
    $('win-val').textContent = state.winScore;
  }

  function startOAuth() {
    const clientId = FIREBASE_CONFIG.oauthClientId || '';
    if (!clientId || clientId === 'TON_OAUTH_CLIENT_ID') {
      toast('Configure oauthClientId dans firebase-config.js', 'error');
      return;
    }
    YouTube.startOAuth(clientId);
  }

  // ── Local mode setup ──────────────────────────────────────
  function renderLocalSetup() {
    const list = $('local-players-list');
    list.innerHTML = '';
    // Noms de la dernière partie ; le premier est remplacé par « Ton nom » s'il est rempli
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(LOCAL_PLAYERS_KEY) || '[]'); } catch {}
    const first = state.localSettings?.firstPlayerName || saved[0] || '';
    const others = saved.slice(1).filter(n => n && n !== first);
    addLocalPlayerRow(first);
    if (others.length) others.slice(0, 7).forEach(n => addLocalPlayerRow(n));
    else addLocalPlayerRow('');
  }

  function addLocalPlayerRow(value) {
    const list = $('local-players-list');
    const idx = list.children.length;
    const div = document.createElement('div');
    div.className = 'local-player-row';
    div.innerHTML = `<input type="text" class="local-player-input" placeholder="Joueur ${idx + 1}" maxlength="20" value="${esc(value)}" />` +
      (idx >= 1 ? `<button class="btn-remove" onclick="this.parentElement.remove()">✕</button>` : '');
    list.appendChild(div);
    if (!value) div.querySelector('input').focus();
  }

  function addLocalPlayer() {
    const list = $('local-players-list');
    if (list.children.length >= 8) { toast('Maximum 8 joueurs', 'error'); return; }
    addLocalPlayerRow('');
  }

  async function startLocalGame() {
    const inputs = document.querySelectorAll('.local-player-input');
    const names = Array.from(inputs).map(i => i.value.trim()).filter(n => n);
    if (names.length < 2) { toast('Entre au moins 2 noms de joueurs', 'error'); return; }

    const s = state.localSettings;
    if (!s?.songs?.length) { toast('Aucune chanson : reviens au formulaire', 'error'); go('create'); return; }

    const hostId = Game.makePlayerId();
    let gs = Game.createGameState({
      hostId,
      hostName: names[0],
      winScore: s.winScore,
      songs: s.songs,
      showInfo: s.showInfo,
      showVideo: s.showVideo,
      listenSec: s.listenSec,
    });
    for (let i = 1; i < names.length; i++) {
      gs = Game.addPlayer(gs, Game.makePlayerId(), names[i]);
    }
    // Ordre de jeu tiré au sort (pas toujours le même premier joueur)
    const order = Game.randomTurnOrder(gs.players);
    Object.values(gs.players).forEach(p => { p.order = order[p.id]; });
    gs.status = 'playing';

    localStorage.setItem(LOCAL_PLAYERS_KEY, JSON.stringify(names));

    state.localMode = true;
    state.gameState = gs;
    state.myId = hostId;

    go('game');
    renderLocalTurn(gs);
  }

  function renderLocalTurn(gs) {
    state.gameState = gs;
    const currentId = Game.getCurrentPlayerId(gs);
    const currentPlayer = gs.players[currentId];
    state.myId = currentId;

    $('gh-turn').textContent = `Tour ${gs.turn}`;
    $('gh-player').textContent = `À toi, ${currentPlayer?.name || '…'} !`;
    const badge = $('gh-phase-badge');
    if (badge) {
      if (gs.phase === 'final_round') { badge.textContent = 'TOUR FINAL'; badge.style.display = ''; }
      else if (gs.phase === 'overtime') { badge.textContent = 'PROLONGATION'; badge.style.display = ''; }
      else { badge.style.display = 'none'; }
    }
    renderScoreChips(gs);
    $('screen-game').classList.add('shared');
    _renderBoard(gs);          // téléphone : précédent / suivant
    _renderLocalRows(gs);      // grand écran : tous les joueurs, rangées fixes

    // Même appareil pour tous : pas d'étape « Je suis prêt », on passe directement au tirage
    $('draw-prompt').textContent = `${currentPlayer?.name || '…'}, c'est ton tour !`;
    localReady();
    _scrollToAction();
  }

  // Grand écran « Même écran » : amène la zone d'action (et le joueur en cours juste dessous) à l'écran
  function _scrollToAction() {
    if (!_isBoardWide()) return;
    const phase = [...document.querySelectorAll('#screen-game .phase')].find(p => p.style.display !== 'none');
    phase?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function localReady() {
    const gs = state.gameState;
    const me = gs?.players[state.myId];
    showPhase('draw');
    $('local-ready-btn').style.display = 'none';
    $('wait-timeline-preview').style.display = '';
    const tl = me?.timeline || [];
    const earned = tl.filter(c => !c.isAnchor).length;
    $('tl-count').textContent = earned;
    $('tl-s').textContent = earned > 1 ? 's' : '';
    renderTimelineScroll($('timeline-display'), tl);
  }

  async function _placeLocal(position) {
    clearListenTimer();
    const gs = state.gameState;
    const song = Game.getCurrentSong(gs);
    const me = gs.players[state.myId];
    if (!song || !me) return;

    const correct = Game.checkPlacement(me.timeline || [], song, position);
    state.lastPlacement = { position, song, oldTimeline: me.timeline || [], correct, playerId: state.myId };
    const newState = Game.applyResult(gs, state.myId, song, correct);
    state.gameState = newState;

    showResult(gs, song, correct, me.timeline || []);

    // Mode local : le bouton "Continuer" gère l'avance, pas de timer
  }

  // ── Choix des listes (création de partie) ──────────────────
  // Les chansons viennent de la bibliothèque (Firebase) : plus de clé API
  // ni de lien YouTube à la création. Voir Game.buildDeck pour le tirage.

  const CREATE_PREFS_KEY = 'hitster_create_prefs';
  let _createData = { playlists: {}, songs: {}, history: {}, historyResetAt: 0 };

  function _extractPlaylistId(rawUrl) {
    try {
      const u = new URL(rawUrl.trim());
      return u.searchParams.get('list') || null;
    } catch { return null; }
  }

  function _defaultMaxYear() { return new Date().getFullYear(); }

  async function showCreate() {
    go('create');
    if (!$('opt-max-year').value) $('opt-max-year').value = _defaultMaxYear();
    $('create-playlists').innerHTML = '<p class="lib-hint">Chargement des listes…</p>';
    await initFirebase();
    try {
      const { ref, get } = window._fbImports;
      const [pl, songs, hist, reset] = await Promise.all([
        get(ref(getDb(), 'playlists')), get(ref(getDb(), 'songs')),
        get(ref(getDb(), 'history')), get(ref(getDb(), 'historyResetAt')),
      ]);
      _createData = { playlists: pl.val() || {}, songs: songs.val() || {}, history: hist.val() || {}, historyResetAt: reset.val() || 0 };
    } catch (e) {
      console.error('Lecture de la bibliothèque impossible :', e);
      $('create-playlists').innerHTML = '<p class="lib-hint">Impossible de lire les listes. Réessaie plus tard.</p>';
      return;
    }
    _renderCreatePlaylists();
  }

  function _renderCreatePlaylists() {
    const ids = Object.keys(_createData.playlists)
      .sort((a, b) => (_createData.playlists[a].name || '').localeCompare(_createData.playlists[b].name || ''));
    if (!ids.length) {
      $('create-playlists').innerHTML = `<p class="lib-hint">Aucune liste dans la bibliothèque pour l'instant.
        L'administrateur doit en ajouter (accueil → 📚 Bibliothèque).</p>`;
      updateCreateCount();
      return;
    }
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem(CREATE_PREFS_KEY) || '{}'); } catch {}
    const checked = new Set(prefs.ids || []);
    const pcts = prefs.pcts || {};

    $('create-playlists').innerHTML = ids.map(id => {
      const p = _createData.playlists[id];
      const n = Game.countAvailable(_createData.songs, [id], 1900, 2100);
      return `
        <div class="create-pl-row">
          <label class="create-pl-check">
            <input type="checkbox" class="create-pl-box" data-id="${id}" ${checked.has(id) ? 'checked' : ''}
              onchange="App.updateCreateCount()" />
            <span><b>${esc(p.name)}</b> <span class="create-pl-n">${n} chansons</span></span>
          </label>
          <input type="number" class="create-pl-pct" data-id="${id}" min="1" max="100" placeholder="%"
            value="${pcts[id] || ''}" oninput="App.updateCreateCount()" />
        </div>`;
    }).join('');
    updateCreateCount();
  }

  // Sélection du formulaire : { selection: [{id, pct}], minYear, maxYear }
  function _getCreateSelection() {
    const pctOf = id => parseInt(document.querySelector(`.create-pl-pct[data-id="${id}"]`)?.value) || null;
    const selection = Array.from(document.querySelectorAll('.create-pl-box:checked'))
      .map(box => ({ id: box.dataset.id, pct: pctOf(box.dataset.id) }));
    const minYear = parseInt($('opt-min-year').value) || 1900;
    const maxYear = parseInt($('opt-max-year').value) || _defaultMaxYear();
    return { selection, minYear, maxYear };
  }

  // Compteur « N chansons disponibles » (et mémorise les choix pour la prochaine fois)
  function updateCreateCount() {
    const { selection, minYear, maxYear } = _getCreateSelection();
    const pcts = {};
    selection.forEach(s => { if (s.pct) pcts[s.id] = s.pct; });
    localStorage.setItem(CREATE_PREFS_KEY, JSON.stringify({ ids: selection.map(s => s.id), pcts }));
    const el = $('create-count');
    if (!el) return;
    if (!selection.length) { el.textContent = 'Coche au moins une liste.'; return; }
    const n = Game.countAvailable(_createData.songs, selection.map(s => s.id), minYear, maxYear);
    el.textContent = `${n} chanson${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}` +
      (n > 80 ? ' (une partie en tire 80)' : '');
  }

  // Prépare le paquet ; remet l'historique à zéro si la règle des 75 % s'applique.
  // Renvoie la liste des cartes, ou null (avec un message) si impossible.
  async function _buildDeckFromForm() {
    const { selection, minYear, maxYear } = _getCreateSelection();
    if (!selection.length) { toast('Coche au moins une liste de lecture', 'error'); return null; }
    if (minYear > maxYear) { toast('L\'année de début doit précéder l\'année de fin', 'error'); return null; }
    const deck = Game.buildDeck({
      songsById: _createData.songs, selection, minYear, maxYear,
      history: _createData.history, historyResetAt: _createData.historyResetAt,
    });
    if (!deck.songs.length) { toast('Aucune chanson disponible avec ces choix', 'error'); return null; }
    if (deck.historyReset) {
      try {
        const { ref, set, serverTimestamp } = window._fbImports;
        await set(ref(getDb(), 'historyResetAt'), serverTimestamp());
        toast('Presque tout a été joué récemment : historique remis à zéro');
      } catch (e) {
        console.warn('Remise à zéro de l\'historique refusée :', e);
      }
    }
    return deck.songs;
  }

  // Note la date de passage d'une chanson dans l'historique partagé
  function _recordHistory(videoId) {
    if (!videoId) return;
    waitForFirebase(async () => {
      try {
        const { ref, set, serverTimestamp } = window._fbImports;
        await set(ref(getDb(), 'history/' + videoId), serverTimestamp());
      } catch (e) {
        console.warn('Historique non enregistré :', e.message);
      }
    });
  }

  // ── Create game ────────────────────────────────────────────
  async function createGame() {
    const name = $('host-name').value.trim();
    const mode = document.querySelector('input[name="game-mode"]:checked')?.value || 'multi';
    _rememberName(name);
    localStorage.setItem(GAME_MODE_KEY, mode);
    const settings = {
      winScore: parseInt($('win-val').textContent) || 10,
      showInfo: $('opt-show-info').checked,
      showVideo: $('opt-show-video').checked,
      listenSec: parseInt($('opt-listen-sec').value) || 30,
    };

    if (mode === 'local') {
      const songs = await _buildDeckFromForm();
      if (!songs) return;
      state.localSettings = { ...settings, songs, firstPlayerName: name };
      renderLocalSetup();
      go('local-setup');
      return;
    }

    if (!name) { _flagMissingName('host-name'); return; }

    state.myId = state.myId || Game.makePlayerId();

    // Connexion Firebase obligatoire : les règles de la base exigent l'identifiant de l'hôte
    if (!(await initFirebase()) || !getUid()) {
      toast('Connexion au serveur impossible, réessaie plus tard', 'error');
      return;
    }
    const songs = await _buildDeckFromForm();
    if (!songs) return;
    const code = await _findFreeCode();
    if (!code) { toast('Impossible de réserver un code de partie, réessaie', 'error'); return; }
    state.gameCode = code;
    state.winScore = settings.winScore;

    go('lobby');
    $('lobby-code').textContent = code;
    $('loading-songs').style.display = 'none';
    $('start-btn').style.display = 'none';
    $('lobby-waiting').style.display = 'none';

    const gs = Game.createGameState({
      hostId: state.myId,
      hostUid: getUid(),
      hostName: name,
      songs,
      ...settings,
    });

    waitForFirebase(async () => {
      const { ref, set } = window._fbImports;
      const db = getDb();
      const gameRef = ref(db, 'games/' + code);
      try {
        await set(gameRef, gs);
      } catch (e) {
        // Refus des règles (ex. le code vient d'être pris par quelqu'un d'autre)
        console.error('Création de partie refusée :', e);
        toast('Création de la partie refusée, réessaie', 'error');
        go('create');
        return;
      }
      state.gameRef = gameRef;
      subscribeToGame(code);
      $('start-btn').style.display = 'block';
      $('lobby-waiting').style.display = 'block';
    });
  }

  // Tire des codes au hasard jusqu'à en trouver un libre (null si échec)
  async function _findFreeCode() {
    const { ref, get } = window._fbImports;
    for (let i = 0; i < 10; i++) {
      const code = Game.makeCode(i < 7 ? 4 : 5);   // 4 lettres d'abord, 5 si les codes courts sont pris
      try {
        const snap = await get(ref(getDb(), 'games/' + code));
        if (!snap.exists()) return code;
      } catch (e) {
        console.error('Vérification du code impossible :', e);
        return null;
      }
    }
    return null;
  }

  // ── Join game ──────────────────────────────────────────────
  async function joinGame() {
    const name = $('join-name').value.trim();
    const code = $('join-code').value.trim().toUpperCase();
    if (!name) { _flagMissingName('join-name'); return; }
    _rememberName(name);
    if (!code) { toast('Entre le code de la partie', 'error'); return; }

    waitForFirebase(async () => {
      const { ref, get, update } = window._fbImports;
      const db = getDb();
      const gameRef = ref(db, 'games/' + code);
      const uid = getUid();
      if (!uid) { toast('Connexion au serveur impossible, réessaie plus tard', 'error'); return; }

      let snap;
      try {
        snap = await get(gameRef);
      } catch (e) {
        console.error('Lecture de la partie refusée :', e);
        toast('Partie introuvable', 'error');
        return;
      }
      if (!snap.exists()) { toast('Partie introuvable', 'error'); return; }
      const gs = snap.val();
      const alreadyIn = gs.players?.[state.myId]?.uid === uid;

      if (!alreadyIn) {
        if (gs.status !== 'lobby') { toast('Partie déjà commencée', 'error'); return; }
        // On n'écrit que son propre joueur et sa propre inscription :
        // les règles interdisent à un nouveau venu de toucher au reste.
        const updated = Game.addPlayer(gs, state.myId, name, uid);
        try {
          await update(gameRef, {
            [`players/${state.myId}`]: updated.players[state.myId],
            [`members/${uid}`]: true,
          });
        } catch (e) {
          console.error('Inscription refusée :', e);
          toast('Impossible de rejoindre cette partie', 'error');
          return;
        }
      }

      state.gameCode = code;
      state.gameRef = gameRef;
      go('lobby');
      $('lobby-code').textContent = code;
      $('lobby-waiting').style.display = 'block';
      $('start-btn').style.display = 'none';
      $('loading-songs').style.display = 'none';
      subscribeToGame(code);
    });
  }

  // ── Firebase subscription ──────────────────────────────────
  function subscribeToGame(code) {
    waitForFirebase(() => {
      const { ref, onValue } = window._fbImports;
      const db = getDb();
      const gameRef = ref(db, 'games/' + code);
      if (state.unsubscribe) state.unsubscribe();
      state.unsubscribe = onValue(gameRef, snap => {
        if (!snap.exists()) return;
        state.gameState = snap.val();
        onStateUpdate(state.gameState);
      });
    });
  }

  function onStateUpdate(gs) {
    const currentScreen = document.querySelector('.screen.active')?.id;
    // Mon propre résultat à l'écran (avec « Continuer ») — pas celui d'un autre joueur affiché en spectateur
    const inResultPhase = $('phase-result')?.style.display !== 'none' && state.ownResult;

    if (gs.status === 'lobby' && currentScreen === 'screen-lobby') {
      renderLobby(gs);
    } else if (gs.status === 'playing' && currentScreen !== 'screen-game') {
      go('game');
      renderGame(gs);
    } else if (gs.status === 'playing') {
      const isMyTurn = Game.getCurrentPlayerId(gs) === state.myId;
      // Pendant que j'écoute et place ma carte, ne pas revenir à « Tirer une carte »
      // (ex. carte suivante après une vidéo non disponible) : juste rafraîchir les scores
      if (isMyTurn && state.ownPlace && $('phase-place')?.style.display !== 'none') {
        // Le grand écran signale que la vidéo de ma carte ne joue pas : carte suivante
        const mySong = Game.getCurrentSong(state.gameState);
        if (gs.nowPlaying?.unavailable && mySong && gs.nowPlaying.unavailable === mySong.id) {
          toast('Vidéo non disponible sur le grand écran : carte suivante', 'error');
          _skipToNextCard();
          return;
        }
        renderScoreChips(gs);
        return;
      }
      if (inResultPhase) {
        // Grand écran : dès que le joueur suivant tire sa carte, on passe à l'écoute (musique)
        const np = gs.nowPlaying;
        if (!isMyTurn && np && np.by !== state.myId && (_isBoardWide() || _isMusicDevice(gs))) {
          clearTimeout(state.resultTimer);
          renderGame(gs);
          return;
        }
        if (!isMyTurn) {
          clearTimeout(state.resultTimer); // un autre joue, annule le timer
          // Mettre à jour le header sans quitter la phase résultat
          const currentPlayer = gs.players[Game.getCurrentPlayerId(gs)];
          $('gh-turn').textContent = `Tour ${gs.turn}`;
          $('gh-player').textContent = `${currentPlayer?.name || '…'} joue`;
          renderScoreChips(gs);
          const badge = $('gh-phase-badge');
          if (badge) {
            if (gs.phase === 'final_round') { badge.textContent = 'TOUR FINAL'; badge.style.display = ''; }
            else if (gs.phase === 'overtime') { badge.textContent = 'PROLONGATION'; badge.style.display = ''; }
            else { badge.style.display = 'none'; }
          }
          return;
        }
        // C'est de nouveau mon tour — attendre le clic sur "Continuer"
        clearTimeout(state.resultTimer);
        return;
      }
      renderGame(gs);
    } else if (gs.status === 'finished') {
      if (inResultPhase) {
        // Laisser le résultat visible avant d'afficher l'écran de victoire
        clearTimeout(state.resultTimer);
        state.resultTimer = setTimeout(() => renderWin(state.gameState), 3000);
      } else {
        renderWin(gs);
      }
    }
  }

  // ── Lobby render ───────────────────────────────────────────
  function renderLobby(gs) {
    const players = Object.values(gs.players).sort((a, b) => a.joinedAt - b.joinedAt);
    $('lobby-players').innerHTML = players.map(p => `
      <div class="player-row">
        <div class="pr-dot" style="background:${p.color}"></div>
        <div class="pr-name">${esc(p.name)}</div>
        ${p.isHost ? '<div class="pr-host">HÔTE</div>' : ''}
      </div>
    `).join('');

    const amHost = gs.players[state.myId]?.isHost;
    if (amHost && players.length >= 2) {
      $('start-btn').style.display = 'block';
      $('lobby-waiting').style.display = 'none';
    }
  }

  function shareCode() {
    const url = window.location.origin + window.location.pathname + '?game=' + state.gameCode;
    if (navigator.share) {
      navigator.share({ title: 'Hitster — Rejoins ma partie !', url });
    } else {
      navigator.clipboard.writeText(url);
      toast('Lien copié !');
    }
  }

  // ── Start game (host only) ─────────────────────────────────
  async function startGame() {
    if (!state.gameCode) return;
    waitForFirebase(async () => {
      const { ref, update } = window._fbImports;
      const db = getDb();
      // Ordre de jeu tiré au sort au lancement, enregistré pour tous les joueurs
      const order = Game.randomTurnOrder(state.gameState?.players || {});
      const changes = { status: 'playing', currentPlayerIndex: 0 };
      Object.entries(order).forEach(([id, rank]) => { changes[`players/${id}/order`] = rank; });
      try {
        await update(ref(db, 'games/' + state.gameCode), changes);
      } catch (e) {
        console.error('Lancement refusé :', e);
        toast('Impossible de lancer la partie', 'error');
      }
    });
  }

  // ── Game render ────────────────────────────────────────────
  function renderGame(gs) {
    if (state.localMode) { renderLocalTurn(gs); return; }
    const currentId = Game.getCurrentPlayerId(gs);
    const isMyTurn = currentId === state.myId;
    const me = gs.players[state.myId];
    const currentPlayer = gs.players[currentId];
    // Header
    $('gh-turn').textContent = `Tour ${gs.turn}`;
    $('gh-player').textContent = isMyTurn ? 'À toi !' : `${currentPlayer?.name || '…'} joue`;

    // Badge Tour final / Prolongation
    const badge = $('gh-phase-badge');
    if (badge) {
      if (gs.phase === 'final_round') {
        badge.textContent = 'TOUR FINAL';
        badge.style.display = '';
      } else if (gs.phase === 'overtime') {
        badge.textContent = 'PROLONGATION';
        badge.style.display = '';
      } else {
        badge.style.display = 'none';
      }
    }

    renderScoreChips(gs);

    $('screen-game').classList.add('shared');
    _renderBoard(gs);
    state.ownResult = false;
    state.ownPlace = false;

    const turnKey = `${gs.turn}:${currentId}`;
    const newTurn = state.lastTurnKey !== turnKey;
    state.lastTurnKey = turnKey;

    if (!isMyTurn) {
      const np = gs.nowPlaying;
      const lr = gs.lastResult;
      // Grand écran (ou appareil de l'hôte) : on suit le tour de l'autre joueur en direct
      const follow = _isBoardWide() || _isMusicDevice(gs);
      if (follow && np && np.by === currentId) {
        _showListening(gs, np);
      } else {
        _stopListening();
        if (follow && lr && lr.turn === gs.turn - 1) {
          _showSpectatorResult(gs, lr);
        } else {
          showPhase('wait');
          const initials = (currentPlayer?.name || '?')[0].toUpperCase();
          $('wait-avatar').textContent = initials;
          $('wait-avatar').style.borderColor = currentPlayer?.color || 'var(--border-strong)';
          $('wait-text').textContent = `${currentPlayer?.name || '…'} joue son tour…`;
          $('wait-tl-label').textContent = 'Ta ligne du temps';
          renderTimelineScroll($('timeline-mini-wait'), me?.timeline || []);
          _renderLocalRows(gs);
        }
      }
    } else {
      // My turn — show draw phase
      _stopListening();
      showPhase('draw');
      $('draw-prompt').textContent = "C'est ton tour !";
      const tl = me?.timeline || [];
      const earned = tl.filter(c => !c.isAnchor).length;
      $('tl-count').textContent = earned;
      $('tl-s').textContent = earned > 1 ? 's' : '';
      renderTimelineScroll($('timeline-display'), tl);
      _renderLocalRows(gs);
    }
    if (newTurn) _scrollToAction();
  }

  // ── Grand écran : suivre le tour d'un autre joueur ──────────

  // L'autre joueur écoute : carte de la chanson et minuterie ; musique sur l'appareil de l'hôte.
  // Rappelé à chaque mise à jour : la musique et la minuterie ne démarrent qu'une fois par carte.
  function _showListening(gs, np) {
    const song = gs.songs?.[np.songIndex];
    if (!song) return;
    const player = gs.players[np.by];
    showPhase('place');
    state.ownPlace = false;  // écoute de spectateur : les mises à jour doivent passer
    _renderSongCard(gs, song);
    // Lecture seule : pas de « + » ni de bouton Annuler pour les spectateurs
    $('timeline-interactive').innerHTML = '';
    document.querySelector('#phase-place .btn-cancel').style.display = 'none';
    document.querySelector('#phase-place .place-instructions').textContent =
      `${player?.name || '…'} écoute et place sa carte…`;
    _renderLocalRows(gs);
    const key = `${np.by}:${np.songIndex}:${np.at}`;
    if (state.listeningKey === key) return;
    state.listeningKey = key;
    startListenTimer(gs.listenSec || 90);
    _startSongAudio(gs, song);
  }

  function _stopListening() {
    if (!state.listeningKey) return;
    state.listeningKey = null;
    clearListenTimer();
    _stopVideo();
  }

  // Résultat du joueur qui vient de jouer (en attendant que le suivant tire sa carte)
  function _showSpectatorResult(gs, lr) {
    const player = gs.players[lr.playerId];
    const next = gs.players[Game.getCurrentPlayerId(gs)];
    showPhase('result');
    $('result-next-btn').style.display = 'none';
    $('year-correction-wrap').style.display = 'none';
    const banner = $('result-banner');
    banner.className = 'result-banner ' + (lr.correct ? 'correct' : 'wrong');
    banner.innerHTML = `${esc(player?.name || '…')} : ${lr.correct ? 'Correct !' : 'Raté !'} ` +
      `<strong>${esc(lr.title)}</strong>${lr.artist ? ' de ' + esc(lr.artist) : ''} (${lr.year})`;
    $('result-song').innerHTML = _resultSongHtml(lr);
    renderTimelineScroll($('timeline-result'), player?.timeline || [], lr.correct ? lr.songId : null);
    $('result-next-hint').textContent = `C'est maintenant au tour de ${next?.name || '…'}…`;
    _renderLocalRows(gs, { highlightId: lr.correct ? lr.songId : null });
  }

  // Pochette, titre, artiste, année (résultat d'un placement)
  function _resultSongHtml(song) {
    return `
      <div class="rs-thumb">${song.thumb ? `<img src="${esc(song.thumb)}" alt="">` : '♪'}</div>
      <div class="rs-info">
        <div class="rs-title">${esc(song.title)}</div>
        <div class="rs-artist">${esc(song.artist || '')}</div>
        <div class="rs-year">${song.year}</div>
      </div>`;
  }

  // ── « Même écran » sur grand écran : une rangée par joueur, toujours dans le même ordre ──
  //   interactiveSong : pendant le placement, les « + » apparaissent dans la rangée du joueur en cours
  //   timelineOf      : lignes du temps à afficher à la place de celles de gs (résultat d'un placement)
  //   highlightId     : carte à mettre en évidence (celle qu'on vient de gagner)
  function _renderLocalRows(gs, { interactiveSong = null, timelineOf = {}, highlightId = null } = {}) {
    const top = $('local-rows-top');   // joueurs avant le joueur en cours (au-dessus de la zone d'action)
    const el = $('local-rows');        // joueur en cours et suivants (sous la zone d'action)
    if (!_isBoardWide()) {
      [top, el].forEach(c => { c.style.display = 'none'; c.innerHTML = ''; });
      return;
    }
    const currentId = Game.getCurrentPlayerId(gs);
    const ids = Game.getPlayerOrder(gs);
    const split = Math.max(0, ids.indexOf(currentId));
    const rowHtml = id => {
      const p = gs.players[id];
      const cards = (timelineOf[id] || p.timeline || []).filter(c => !c.isAnchor).length;
      const isCurrent = id === currentId;
      return `
        <div class="local-row${isCurrent ? ' current' : ''}${p.eliminated ? ' eliminated' : ''}" id="lrow-${id}">
          <div class="lrow-head">
            <span class="board-dot" style="background:${p.color}"></span>
            <span class="lrow-name">${esc(p.name)}</span>
            <span class="lrow-score">${cards} / ${gs.winScore || 10}</span>
            ${isCurrent ? '<span class="lrow-badge">À toi !</span>' : ''}
            ${p.eliminated ? '<span class="lrow-badge out">Éliminé</span>' : ''}
          </div>
          <div class="lrow-tl" id="lrow-tl-${id}"></div>
        </div>`;
    };
    top.innerHTML = ids.slice(0, split).map(rowHtml).join('');
    el.innerHTML = ids.slice(split).map(rowHtml).join('');
    top.style.display = split ? '' : 'none';
    el.style.display = '';
    // Pochettes : retrouvées parmi les chansons de la partie (rien de plus à charger)
    const thumbs = {};
    (gs.songs || []).forEach(s => { if (s?.id && s.thumb) thumbs[s.id] = s.thumb; });
    const thumbOf = id => thumbs[id] || '';

    ids.forEach(id => {
      const box = $('lrow-tl-' + id);
      const tl = timelineOf[id] || gs.players[id].timeline || [];
      if (interactiveSong && id === currentId) {
        box.classList.add('timeline-interactive');
        renderTimelineInteractive(box, tl, interactiveSong, thumbOf);
      } else {
        box.classList.add('timeline-scroll');
        renderTimelineScroll(box, tl, highlightId, thumbOf);
      }
    });
  }

  // ── Plateau : lignes du temps du joueur précédent (au-dessus) et du suivant (en dessous) ──
  // Le joueur en cours reste au milieu (phases du tour). À 2 joueurs, une seule rangée.
  // « Chacun son écran » : plateau masqué sur téléphone par le CSS (.board-multi).
  function _renderBoard(gs) {
    const order = Game.getActiveOrder(gs);          // joueurs non éliminés, dans l'ordre de jeu
    const currentId = Game.getCurrentPlayerId(gs);
    const n = order.length;
    const i = order.indexOf(currentId);
    const prevId = n > 1 && i >= 0 ? order[(i - 1 + n) % n] : null;
    const nextId = n > 2 && i >= 0 ? order[(i + 1) % n] : null;
    _renderBoardRow($('board-prev'), gs, prevId, n === 2 ? 'Adversaire' : 'Précédent');
    _renderBoardRow($('board-next'), gs, nextId, 'Suivant');
  }

  function _renderBoardRow(el, gs, playerId, label) {
    const p = playerId ? gs.players[playerId] : null;
    el.classList.toggle('board-multi', !state.localMode);
    if (!p) { el.innerHTML = ''; el.style.display = 'none'; return; }
    el.style.display = '';
    const cards = (p.timeline || []).filter(c => !c.isAnchor).length;
    const isMe = !state.localMode && playerId === state.myId;
    // Ouvert sur grand écran ; replié sur téléphone (touchable pour l'ouvrir)
    const open = window.matchMedia('(min-width: 760px)').matches;
    el.innerHTML = `
      <details class="board-row"${open ? ' open' : ''}>
        <summary>
          <span class="board-dot" style="background:${p.color}"></span>
          <span class="board-label">${label}</span>
          <b>${esc(p.name)}${isMe ? ' (toi)' : ''}</b>
          <span class="board-count">${cards} carte${cards > 1 ? 's' : ''}</span>
        </summary>
        <div class="timeline-scroll board-tl"></div>
      </details>`;
    renderTimelineScroll(el.querySelector('.board-tl'), p.timeline || []);
  }

  function showPhase(name) {
    ['wait', 'draw', 'place', 'result'].forEach(p => {
      const el = $('phase-' + p);
      // '' = laisser le CSS décider (colonne sur téléphone, grille sur grand écran)
      if (el) el.style.display = p === name ? '' : 'none';
    });
  }

  function renderScoreChips(gs) {
    const order = Game.getPlayerOrder(gs);
    $('gh-scores').innerHTML = order.map(id => {
      const p = gs.players[id];
      const isMe = id === state.myId;
      const elim = p.eliminated;
      return `<div class="score-chip${isMe ? ' me' : ''}${elim ? ' eliminated' : ''}">
        <div class="dot" style="background:${p.color}"></div>
        <span class="chip-name">${esc(p.name)}</span>
        <span class="chip-score">${p.score}<span class="chip-win">/${gs.winScore}</span></span>
      </div>`;
    }).join('');
  }

  // ── Listen timer ──────────────────────────────────────────
  function startListenTimer(totalSec) {
    clearListenTimer();
    let remaining = totalSec;
    const bar = $('listen-timer-bar');
    const text = $('listen-timer-text');
    function tick() {
      const m = Math.floor(remaining / 60);
      const s = remaining % 60;
      text.textContent = `${m}:${String(s).padStart(2, '0')}`;
      bar.style.width = `${(remaining / totalSec) * 100}%`;
      if (remaining <= 0) { clearListenTimer(); return; }
      remaining--;
    }
    tick();
    state.listenTimer = setInterval(tick, 1000);
  }

  function clearListenTimer() {
    if (state.listenTimer) { clearInterval(state.listenTimer); state.listenTimer = null; }
  }

  function cancelCard() {
    clearListenTimer();
    _stopVideo();
    const gs = state.gameState;
    if (!gs) { showPhase('draw'); return; }
    if (state.localMode) {
      state.gameState = { ...gs, songIndex: (gs.songIndex || 0) + 1 };
      showPhase('draw');
      return;
    }
    waitForFirebase(async () => {
      const { ref, update } = window._fbImports;
      const db = getDb();
      await update(ref(db, 'games/' + state.gameCode), {
        songIndex: (gs.songIndex || 0) + 1,
        nowPlaying: null,            // le grand écran arrête la musique
      });
    });
    showPhase('draw');
  }

  // ── Draw card ──────────────────────────────────────────────
  async function drawCard() {
    const gs = state.gameState;
    const song = Game.getCurrentSong(gs);
    if (!song) { toast('Plus de chansons !', 'error'); return; }

    // L'année vient de la banque : plus aucune recherche pendant la partie
    _recordHistory(song.id);

    showPhase('place');
    state.ownPlace = true;   // c'est MA carte (pas une écoute de spectateur)
    document.querySelector('#phase-place .btn-cancel').style.display = '';
    document.querySelector('#phase-place .place-instructions').textContent = 'Place cette chanson dans ta ligne du temps ↓';
    startListenTimer(gs.listenSec || 90);
    _renderSongCard(gs, song);

    // « Chacun son écran » : annoncer la chanson pour que le grand écran la joue et l'affiche
    if (!state.localMode) {
      state.listeningKey = null;
      waitForFirebase(async () => {
        try {
          const { ref, update, serverTimestamp } = window._fbImports;
          await update(ref(getDb(), 'games/' + state.gameCode), {
            nowPlaying: { songIndex: gs.songIndex || 0, by: state.myId, at: serverTimestamp() },
          });
        } catch (e) { console.warn('nowPlaying non enregistré :', e.message); }
      });
    }

    // Render interactive timeline
    const me = gs.players[state.myId];
    renderTimelineInteractive($('timeline-interactive'), me?.timeline || [], song);
    // « Même écran » sur grand écran : les « + » apparaissent dans la rangée du joueur
    if (_isBoardWide()) {
      _renderLocalRows(gs, { interactiveSong: song });
      _scrollToAction();
    }

    _startSongAudio(gs, song);
  }

  // Carte de la chanson (titre masqué si l'option « Afficher titre / artiste » est décochée)
  function _renderSongCard(gs, song) {
    toggleInfo(gs.showInfo !== false);
    toggleVideo(gs.showVideo !== false);
    $('sc-title').textContent = song.title;
    $('sc-artist').textContent = song.artist || '—';
    const note = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-dim);font-size:24px;">♪</div>`;
    $('sc-thumb').innerHTML = (gs.showInfo && song.thumb)
      ? `<img src="${esc(song.thumb)}" onerror="this.style.display='none'" />`
      : note;
  }

  // Musique : « Même écran » → cet appareil ; « Chacun son écran » → seulement l'appareil de l'hôte
  function _startSongAudio(gs, song) {
    const wrap = $('yt-wrap');
    const note = text => `<div class="yt-note">${text}</div>`;
    if (!state.localMode && !_isMusicDevice(gs)) {
      _stopVideo();
      wrap.innerHTML = note('🔊 La musique joue sur le grand écran');
      return;
    }
    if (song.id) {
      const start = 30;
      _playVideo(song.id, start, start + (gs.listenSec || 30));
    } else {
      _stopVideo();
      wrap.innerHTML = note('Vidéo non disponible — écoute sur YouTube Music 🎵');
    }
  }

  // ── Lecteur YouTube ─────────────────────────────────────────
  // On utilise l'API officielle du lecteur (chargée au démarrage) pour être prévenu
  // quand une vidéo refuse de jouer. Si elle n'est pas encore chargée : simple cadre.

  function _loadYouTubeApi() {
    if (window.YT?.Player || $('yt-api-script')) return;
    const s = document.createElement('script');
    s.id = 'yt-api-script';
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  }

  function _stopVideo() {
    try { state.ytPlayer?.destroy(); } catch {}
    state.ytPlayer = null;
    const frame = $('yt-frame');
    if (frame && frame.tagName === 'IFRAME') frame.src = '';
  }

  function _playVideo(videoId, start, end) {
    _stopVideo();
    const wrap = $('yt-wrap');
    if (window.YT?.Player) {
      wrap.innerHTML = '<div id="yt-frame"></div>';   // remplacé par le lecteur
      state.ytPlayer = new YT.Player('yt-frame', {
        videoId, width: '100%', height: '100%',
        playerVars: { autoplay: 1, start, end, rel: 0, playsinline: 1 },
        events: { onError: e => _onVideoError(videoId, e.data) },
      });
    } else {
      wrap.innerHTML = `<iframe id="yt-frame" allow="autoplay; encrypted-media" allowfullscreen></iframe>`;
      $('yt-frame').src = `https://www.youtube.com/embed/${videoId}?autoplay=1&start=${start}&end=${end}&rel=0`;
    }
  }

  // Codes d'erreur du lecteur : 100 = introuvable ou privée ; 101 / 150 = lecture interdite
  // sur les autres sites (souvent une maison de disques). 2 et 5 = erreurs passagères, ignorées.
  function _onVideoError(videoId, code) {
    if (![100, 101, 150].includes(code)) return;
    const song = Game.getCurrentSong(state.gameState);
    if (!song || song.id !== videoId) return;          // une autre carte est déjà en cours
    const reason = code === 100 ? 'introuvable ou privée' : 'lecture interdite sur les autres sites';
    toast(`Vidéo non disponible (${reason}) : carte suivante`, 'error');
    if (_admin.isAdmin) _markUnplayable(videoId, `refusée par le lecteur : ${reason}`);

    // « Chacun son écran », tour d'un autre joueur : c'est son téléphone qui tire la carte suivante
    if (!state.localMode && Game.getCurrentPlayerId(state.gameState) !== state.myId) {
      _stopListening();
      waitForFirebase(async () => {
        try {
          const { ref, update } = window._fbImports;
          await update(ref(getDb(), 'games/' + state.gameCode), { 'nowPlaying/unavailable': videoId });
        } catch (e) { console.warn('Signalement non envoyé :', e.message); }
      });
      return;
    }
    _skipToNextCard();
  }

  // Admin : marque la chanson « non jouable » dans la banque (écartée des prochaines parties)
  function _markUnplayable(videoId, reason) {
    waitForFirebase(async () => {
      try {
        const { ref, update } = window._fbImports;
        await update(ref(getDb()), { [`songs/${videoId}/unplayable`]: reason });
      } catch (e) {
        console.warn('Chanson non marquée comme non jouable :', e.message);
      }
    });
  }

  // Passe à la carte suivante et la tire tout de suite (même joueur)
  function _skipToNextCard() {
    clearListenTimer();
    _stopVideo();
    const gs = state.gameState;
    const idx = (gs.songIndex || 0) + 1;
    state.gameState = { ...gs, songIndex: idx };
    if (!state.localMode) {
      waitForFirebase(async () => {
        const { ref, update } = window._fbImports;
        await update(ref(getDb(), 'games/' + state.gameCode), { songIndex: idx });
      });
    }
    drawCard();
  }

  // ── Timeline renderers ─────────────────────────────────────

  // Une tuile par chanson (deux chansons de la même année = deux tuiles côte à côte)
  //   highlight : carte à mettre en évidence ; thumbOf : fonction id → URL de pochette, ou null
  function _cardTile(card, { highlightId = null, thumbOf = null } = {}) {
    const url = thumbOf && !card.isAnchor ? thumbOf(card.id) : '';
    return `
      <div class="tl-card${card.isAnchor ? ' anchor-card' : ''}${highlightId && card.id === highlightId ? ' new-card' : ''}">
        ${url ? `<img class="tl-thumb" src="${esc(url)}" alt="" loading="lazy">` : ''}
        <div class="tl-year">${card.year}</div>
        <div class="tl-title">${card.isAnchor ? 'Départ' : esc(card.title)}</div>
      </div>`;
  }

  // highlightId : identifiant de la carte à mettre en évidence (celle qu'on vient de gagner)
  // thumbOf     : fonction id → URL de pochette (affichée au-dessus de l'année), ou null
  function renderTimelineScroll(container, timeline, highlightId = null, thumbOf = null) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    if (!sorted.length) {
      container.innerHTML = `<div style="font-size:13px;color:var(--text-dim);padding:8px 0;">Ligne du temps vide</div>`;
      return;
    }
    container.innerHTML = _yearGroups(sorted)
      .map((g, i) => (i > 0 ? '<div class="tl-line"></div>' : '') + _groupHtml(g, { highlightId, thumbOf }))
      .join('');
  }

  // Cartes triées, regroupées par année : [{ cards, start (position de la 1re carte) }]
  function _yearGroups(sorted) {
    const groups = [];
    sorted.forEach((c, i) => {
      const last = groups[groups.length - 1];
      if (last && last.cards[0].year === c.year) last.cards.push(c);
      else groups.push({ cards: [c], start: i });
    });
    return groups;
  }

  // Tuiles d'une même année collées ensemble (une tuile par chanson, sans « + » entre elles)
  function _groupHtml(group, opts) {
    const tiles = group.cards.map(c => _cardTile(c, opts)).join('');
    return group.cards.length > 1 ? `<div class="tl-group">${tiles}</div>` : tiles;
  }

  // Placement : un « + » avant la ligne et après chaque groupe d'années.
  // Le « + » place la carte à la position correspondante de la ligne triée (voir Game.checkPlacement).
  // Les tuiles d'une même année restent collées, sans « + » entre elles.
  function renderTimelineInteractive(container, timeline, _song, thumbOf = null) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    let html = `<div class="tl-slot" onclick="App._place(0)">+</div>`;
    _yearGroups(sorted).forEach(g => {
      html += `<div class="tl-line"></div>` + _groupHtml(g, { thumbOf }) + `<div class="tl-line"></div>`;
      html += `<div class="tl-slot" onclick="App._place(${g.start + g.cards.length})">+</div>`;
    });
    container.innerHTML = html;
  }

  // ── Place card ─────────────────────────────────────────────
  async function _place(position) {
    if (state.localMode) { await _placeLocal(position); return; }
    clearListenTimer();
    const gs = state.gameState;
    const song = Game.getCurrentSong(gs);
    const me = gs.players[state.myId];
    if (!song || !me) return;

    const correct = Game.checkPlacement(me.timeline || [], song, position);
    state.lastPlacement = { position, song, oldTimeline: me.timeline || [], correct, playerId: state.myId };
    const newState = Game.applyResult(gs, state.myId, song, correct);
    showResult(gs, song, correct, me.timeline || []);

    // Update Firebase — Firebase rejette les null dans les objets imbriqués,
    // on les remplace par '' pour les champs texte et on omet winnerId si absent
    const cleanTimeline = (newState.players[state.myId].timeline || []).map(card => ({
      year: card.year,
      ...(card.isAnchor ? { isAnchor: true } : {
        id: card.id || '',
        title: card.title || '',
        artist: card.artist || '',
      }),
    }));

    const fbUpdate = {
      songIndex: newState.songIndex,
      currentPlayerIndex: newState.currentPlayerIndex,
      turn: newState.turn,
      status: newState.status,
      phase: newState.phase || 'normal',
      finalRoundTarget: newState.finalRoundTarget || 0,
      [`players/${state.myId}/score`]: newState.players[state.myId].score,
      [`players/${state.myId}/turnsPlayed`]: newState.players[state.myId].turnsPlayed || 1,
      [`players/${state.myId}/timeline`]: cleanTimeline,
      // Pour le grand écran : la musique s'arrête et le résultat s'affiche pour tout le monde
      nowPlaying: null,
      lastResult: {
        playerId: state.myId, turn: gs.turn, correct,
        songId: song.id || '', title: song.title || '', artist: song.artist || '',
        year: song.year || 0, thumb: song.thumb || '',
      },
    };
    if (newState.winnerId) fbUpdate.winnerId = newState.winnerId;

    // Propager les éliminations nouvelles
    Object.values(newState.players).forEach(p => {
      if (p.eliminated && !state.gameState?.players[p.id]?.eliminated) {
        fbUpdate[`players/${p.id}/eliminated`] = true;
      }
    });

    waitForFirebase(async () => {
      const { ref, update } = window._fbImports;
      const db = getDb();
      try {
        await update(ref(db, 'games/' + state.gameCode), fbUpdate);
      } catch (e) {
        console.error('Firebase _place update failed:', e);
        toast('Erreur Firebase : ' + e.message, 'error');
      }
    });
  }

  function showResult(gs, song, correct, oldTimeline) {
    state.resultGs = gs;   // état du tour qui vient d'être joué (pour une correction d'année)
    state.ownResult = true; // mon propre résultat (avec « Continuer »), pas celui d'un autre joueur
    state.ownPlace = false;  // mon placement est terminé
    _stopVideo();

    // Bouton Continuer
    $('result-next-btn').style.display = 'block';

    // Réinitialiser le widget de correction (réservé à l'administrateur : il écrit dans la banque)
    $('year-correction-wrap').style.display = _admin.isAdmin ? 'flex' : 'none';
    $('year-correction-form').style.display = 'none';
    $('btn-year-correct').style.display = '';
    $('btn-year-correct').textContent = 'Corriger l\'année ✎';
    $('year-correction-input').value = song.year || '';

    showPhase('result');

    const banner = $('result-banner');
    const songDesc = song.artist
      ? `<strong>${esc(song.title)}</strong> de ${esc(song.artist)} (${song.year})`
      : `<strong>${esc(song.title)}</strong> (${song.year})`;
    if (correct) {
      banner.className = 'result-banner correct';
      banner.innerHTML = `Correct ! ${songDesc}`;
    } else {
      banner.className = 'result-banner wrong';
      banner.innerHTML = `Raté ! ${songDesc}`;
    }

    $('result-song').innerHTML = _resultSongHtml(song);

    const newTimeline = correct
      ? [...oldTimeline, { id: song.id, title: song.title, artist: song.artist, year: song.year }]
      : oldTimeline;
    renderTimelineScroll($('timeline-result'), newTimeline, correct ? song.id : null);
    if (_isBoardWide()) {
      _renderLocalRows(gs, { timelineOf: { [state.myId]: newTimeline }, highlightId: correct ? song.id : null });
    }

    // Mettre à jour les scores immédiatement (sans attendre Firebase)
    const nextState = Game.applyResult(gs, state.myId, song, correct);
    renderScoreChips(nextState);

    // Indiquer qui joue ensuite
    const nextId = Game.getCurrentPlayerId(nextState);
    const nextPlayer = nextState.players[nextId];
    const hint = $('result-next-hint');
    if (hint && nextPlayer) {
      if (nextState.status === 'finished') {
        hint.textContent = `🏆 ${nextPlayer.name} remporte la partie !`;
      } else if (nextState.phase === 'final_round') {
        hint.textContent = 'TOUR FINAL — tout le monde joue encore une carte !';
      } else if (nextState.phase === 'overtime') {
        hint.textContent = 'PROLONGATION !';
      } else {
        hint.textContent = nextId === state.myId
          ? 'À toi de rejouer bientôt !'
          : `C'est maintenant au tour de ${nextPlayer.name}…`;
      }
    }
  }

  // ── Year correction ───────────────────────────────────────
  const YEAR_CORRECTIONS_KEY = 'hitster_year_corrections';

  function getYearCorrections() {
    try { return JSON.parse(localStorage.getItem(YEAR_CORRECTIONS_KEY) || '{}'); } catch { return {}; }
  }

  // Anciennes corrections gardées dans le navigateur (avant la banque) :
  // seulement lues, pour être transférées dans la banque lors d'une synchro.
  function getUserCorrectedYear(artist, title) {
    return getYearCorrections()[`${artist}|||${title}`] || null;
  }

  function toggleYearCorrection() {
    const form = $('year-correction-form');
    const btn = $('btn-year-correct');
    const open = form.style.display === 'none';
    form.style.display = open ? 'flex' : 'none';
    btn.textContent = open ? 'Annuler ✕' : 'Corriger l\'année ✎';
    if (open) {
      $('year-correction-input').focus();
      // En mode local, suspendre l'auto-avance pendant la correction
      if (state.localMode) { clearTimeout(state.resultTimer); state.resultTimer = null; }
    } else if (state.localMode && !state.resultTimer) {
      // Relancer l'auto-avance si on ferme sans corriger
      _restartResultTimer();
    }
  }

  function resultNext() {
    $('result-next-btn').style.display = 'none';
    clearTimeout(state.resultTimer);
    state.resultTimer = null;
    const gs = state.gameState;
    if (!gs) return;
    if (state.localMode) {
      if (gs.status === 'finished') renderWin(gs); else renderLocalTurn(gs);
    } else {
      renderGame(gs);
    }
  }

  function _restartResultTimer() {
    state.resultTimer = setTimeout(() => {
      state.resultTimer = null;
      const gs = state.gameState;
      if (gs.status === 'finished') renderWin(gs); else renderLocalTurn(gs);
    }, 4000);
  }

  // Correction en partie (admin) : enregistrée dans la banque comme correction manuelle
  function _saveYearToBank(videoId, year) {
    if (!_admin.isAdmin || !videoId) return;
    waitForFirebase(async () => {
      try {
        const { ref, get } = window._fbImports;
        const prev = (await get(ref(getDb(), 'songs/' + videoId))).val();
        if (!prev) return;
        await _saveEntry(videoId, _manualEntry(_songFromEntry(prev), prev, year));
      } catch (e) {
        console.error('Correction non enregistrée dans la banque :', e);
        toast('Correction non enregistrée dans la banque', 'error');
      }
    });
  }

  function applyYearCorrection() {
    const newYear = parseInt($('year-correction-input').value);
    if (!newYear || newYear < 1950 || newYear > new Date().getFullYear()) {
      toast('Année invalide', 'error'); return;
    }

    const lp = state.lastPlacement;
    if (!lp) { toast('Aucun placement à corriger', 'error'); return; }

    _saveYearToBank(lp.song.id, newYear);

    const correctedSong = { ...lp.song, year: newYear };
    const isNowCorrect = Game.checkPlacement(lp.oldTimeline, correctedSong, lp.position);
    const wasCorrect = lp.correct;

    // Mettre à jour l'affichage de la bannière et de la chanson
    const songDesc = correctedSong.artist
      ? `<strong>${esc(correctedSong.title)}</strong> de ${esc(correctedSong.artist)} (${newYear})`
      : `<strong>${esc(correctedSong.title)}</strong> (${newYear})`;

    if (isNowCorrect) {
      $('result-banner').className = 'result-banner correct';
      $('result-banner').innerHTML = `Correct ! ${songDesc}`;
    } else {
      $('result-banner').className = 'result-banner wrong';
      $('result-banner').innerHTML = `Raté ! ${songDesc}`;
    }

    // Mettre à jour la timeline affichée
    const newTimeline = isNowCorrect
      ? [...lp.oldTimeline, { id: correctedSong.id, title: correctedSong.title, artist: correctedSong.artist, year: newYear }]
      : lp.oldTimeline;
    renderTimelineScroll($('timeline-result'), newTimeline, isNowCorrect ? correctedSong.id : null);
    if (_isBoardWide()) {
      _renderLocalRows(state.resultGs || state.gameState, { timelineOf: { [lp.playerId]: newTimeline }, highlightId: isNowCorrect ? correctedSong.id : null });
    }

    // Si le verdict change (raté → correct) : appliquer le point
    if (!wasCorrect && isNowCorrect) {
      const gs = state.gameState;
      const playerId = lp.playerId;
      const player = gs.players[playerId];
      const cleanTimeline = newTimeline.map(card => ({
        year: card.year,
        ...(card.isAnchor ? { isAnchor: true } : { id: card.id || '', title: card.title || '', artist: card.artist || '' }),
      }));

      if (state.localMode) {
        clearTimeout(state.resultTimer);
        state.gameState = {
          ...gs,
          players: { ...gs.players, [playerId]: { ...player, score: player.score + 1, timeline: cleanTimeline } },
        };
        renderScoreChips(state.gameState);
        _restartResultTimer();
      } else {
        waitForFirebase(async () => {
          const { ref, update } = window._fbImports;
          await update(ref(getDb(), 'games/' + state.gameCode), {
            [`players/${playerId}/score`]: player.score + 1,
            [`players/${playerId}/timeline`]: cleanTimeline,
          });
        });
      }
      toast('+1 point accordé !');
    } else if (wasCorrect && !isNowCorrect) {
      toast('Année corrigée — le placement reste incorrect.');
    } else {
      toast('Année corrigée.');
    }

    // Fermer le formulaire
    $('year-correction-form').style.display = 'none';
    $('btn-year-correct').style.display = 'none';

    // Relancer l'auto-avance en local si pas encore fait
    if (state.localMode && !state.resultTimer) _restartResultTimer();
  }

  // ── Toggle title/artist & video ───────────────────────────
  function toggleInfo(show) {
    $('sc-reveal').style.display = show ? '' : 'none';
    $('sc-hidden-hint').style.display = show ? 'none' : '';
  }

  function toggleVideo(show) {
    const wrap = $('yt-wrap');
    // display:none coupe l'audio — on collapse visuellement sans retirer du DOM
    wrap.style.opacity = show ? '' : '0';
    wrap.style.height = show ? '' : '0';
    wrap.style.overflow = show ? '' : 'hidden';
    wrap.style.marginTop = show ? '' : '0';
  }

  function nextTurn() {
    const gs = state.gameState;
    if (!gs || gs.status === 'finished') return;
    renderGame(gs);
  }

  // ── Win screen ─────────────────────────────────────────────
  // Pluie de confettis (CSS : .confetti-layer / .confetti), retirée après 6 s
  function _confetti() {
    const colors = [...Game.PLAYER_COLORS, '#8b5cff', '#ff3d9a', '#ffd166'];
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    for (let i = 0; i < 90; i++) {
      const c = document.createElement('div');
      c.className = 'confetti';
      c.style.left = Math.random() * 100 + 'vw';
      c.style.background = colors[i % colors.length];
      c.style.animationDuration = (2.4 + Math.random() * 2.4) + 's';
      c.style.animationDelay = (Math.random() * 0.8) + 's';
      c.style.transform = `rotate(${Math.random() * 360}deg)`;
      layer.appendChild(c);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 6000);
  }

  function renderWin(gs) {
    go('win');
    const winner = gs.players[gs.winnerId];
    $('win-name').textContent = winner ? winner.name : '?';
    $('win-subtitle').textContent = `gagne la partie avec ${winner?.score || 0} cartes !`;
    // Une seule pluie de confettis par partie (renderWin peut être rappelé à chaque mise à jour)
    const confettiKey = `${state.gameCode || 'local'}:${gs.createdAt}:${gs.winnerId}`;
    if (state.confettiFor !== confettiKey) { state.confettiFor = confettiKey; _confetti(); }

    const sorted = Game.getScoresSorted(gs);
    const ranks = ['🥇', '🥈', '🥉', '4e'];
    $('final-scores').innerHTML = sorted.map((p, i) => `
      <div class="fs-row">
        <div class="fs-rank">${ranks[i] || (i + 1) + 'e'}</div>
        <div class="pr-dot" style="background:${p.color};width:10px;height:10px;border-radius:50%;flex-shrink:0;"></div>
        <div class="fs-name">${esc(p.name)}</div>
        <div class="fs-score">${p.score}</div>
      </div>
    `).join('');
  }

  // ── Bibliothèque : listes de lecture enregistrées (admin) ──
  //
  // Firebase :
  //   playlists/<idListe> = { name, ytName, url, songCount, addedAt, syncedAt }
  //   songs/<idVidéo>     = fiche de banque (année, infos MusicBrainz…)
  //                         + playlists: { <idListe>: true }, thumb, excluded
  // Synchroniser une liste = relire YouTube, étiqueter ses chansons, retirer
  // l'étiquette de celles qui n'y sont plus, puis chercher sur MusicBrainz
  // l'année des chansons absentes de la banque (enregistrées une par une).
  // Une correction manuelle l'emporte toujours et n'est jamais écrasée.

  let _libRun = 0;              // incrémenté pour interrompre une synchro / recherche
  let _libPlaylists = {};       // copie locale de /playlists
  let _libSongs = {};           // copie locale de /songs
  let _libArtists = {};         // copie locale de /artists (solo ou groupe, pour le bingo)
  const DEFAULT_COUNTRY = 'CA';
  let _libCountry = DEFAULT_COUNTRY;   // pays des joueurs (/settings/country)
  let _openPlaylistId = null;   // liste affichée dans l'écran des chansons
  let _checkRows = [];          // lignes de l'écran des chansons
  let _admin = { signedInWithGoogle: false, isAdmin: false, uid: null, name: '' };

  const CHECK_LABELS = {
    searching: 'Recherche…',
    ok:        'OK (MusicBrainz)',
    manual:    'Correction manuelle',
    notfound:  'Introuvable sur MB',
    retry:     'À reprendre (MB indisponible)',
    excluded:  'Exclue des parties',
    unplayable: 'Non jouable',
    checkyear: 'Année à vérifier',
  };

  // ── Fiches de banque ──

  // Garde les champs propres à la bibliothèque lors du remplacement d'une fiche
  function _withExtras(entry, previous) {
    if (previous?.playlists) entry.playlists = previous.playlists;
    if (previous?.thumb) entry.thumb = previous.thumb;
    if (previous?.excluded) entry.excluded = true;
    if (previous?.unplayable) entry.unplayable = previous.unplayable;
    return entry;
  }

  // Fiche à partir d'un résultat MusicBrainz. song = { title, artist, year (mise en ligne) }
  function _entryFromMB(song, mb, previous) {
    return _withExtras({
      title: song.title || '',
      artist: song.artist || '',
      uploadYear: song.year || 0,
      query: `${mb.query.artist} — ${mb.query.title}`,
      mbYear: mb.year || 0,
      mbMatch: mb.match ? `${mb.match.artist} — ${mb.match.title}` : '',
      mbKind: mb.match?.kind || '',
      mbRelease: mb.match?.release || '',
      error: mb.error || '',
      year: mb.year || 0,                 // 0 = année inconnue
      source: 'mb',
      status: mb.year ? 'ok' : (mb.error ? 'retry' : 'notfound'),
      checkedAt: Date.now(),
    }, previous);
  }

  // Fiche pour une correction manuelle (garde les infos MusicBrainz existantes)
  function _manualEntry(song, previous, year) {
    return _withExtras({
      title: song.title || '',
      artist: song.artist || '',
      uploadYear: song.year || 0,
      query: previous?.query || '',
      mbYear: previous?.mbYear || 0,
      mbMatch: previous?.mbMatch || '',
      mbKind: previous?.mbKind || '',
      mbRelease: previous?.mbRelease || '',
      error: '',
      year,
      source: 'manual',
      status: 'ok',
      checkedAt: Date.now(),
    }, previous);
  }

  // Une fiche de la banque vue comme une « chanson » (pour relancer une recherche)
  function _songFromEntry(e) {
    return { title: e.title, artist: e.artist, year: e.uploadYear };
  }

  async function _saveEntry(videoId, entry) {
    const { ref, set } = window._fbImports;
    await set(ref(getDb(), 'songs/' + videoId), entry);
  }

  // Écritures groupées à plusieurs endroits (chacune vérifiée par les règles)
  async function _multiUpdate(updates) {
    const { ref, update } = window._fbImports;
    await update(ref(getDb()), updates);
    // Reporter les mêmes changements dans les copies locales
    for (const [path, val] of Object.entries(updates)) {
      const parts = path.split('/');
      const roots = { songs: _libSongs, playlists: _libPlaylists, artists: _libArtists };
      let obj = roots[parts[0]] || null;
      if (!obj) continue;
      for (let i = 1; i < parts.length - 1; i++) {
        if (obj[parts[i]] === undefined) { if (val === null) { obj = null; break; } obj[parts[i]] = {}; }
        obj = obj[parts[i]];
      }
      if (!obj) continue;
      const last = parts[parts.length - 1];
      if (val === null) delete obj[last]; else obj[last] = val;
    }
  }

  // ── Connexion administrateur (accueil) ──

  async function _renderHomeAdmin() {
    _admin = await getAdminStatus();
    const el = $('home-admin');
    if (!el) return;
    if (!_admin.signedInWithGoogle) {
      el.innerHTML = `<button class="btn-link" onclick="App.adminSignIn()">🔑 Connexion admin</button>`;
    } else if (!_admin.isAdmin) {
      el.innerHTML = `<div class="home-admin-info">Connecté : ${esc(_admin.name)}, mais <b>pas administrateur</b>.<br>
          Ton identifiant : <code class="songs-uid">${esc(_admin.uid)}</code></div>
        <div class="home-admin-row">
          <button class="btn-link" onclick="App.copyUid()">Copier l'identifiant</button>
          <button class="btn-link" onclick="App.adminSignOut()">Déconnexion</button>
        </div>`;
    } else {
      el.innerHTML = `<button class="btn-secondary" onclick="App.openLibrary()">📚 Bibliothèque</button>
        <div class="home-admin-row">
          <span>Admin : ${esc(_admin.name)}</span>
          <button class="btn-link" onclick="App.adminSignOut()">Déconnexion</button>
        </div>`;
    }
  }

  async function adminSignIn() {
    try {
      await signInAdmin();
    } catch (e) {
      console.error('Connexion Google impossible :', e);
      const hints = {
        'auth/operation-not-allowed': 'la connexion Google n\'est pas activée dans la console Firebase',
        'auth/popup-blocked': 'la fenêtre a été bloquée par le navigateur',
        'auth/popup-closed-by-user': 'fenêtre fermée avant la fin',
        'auth/unauthorized-domain': 'ce domaine n\'est pas autorisé dans Authentication → Paramètres',
      };
      toast('Connexion Google impossible : ' + (hints[e.code] || e.code || e.message), 'error');
      return;
    }
    await _renderHomeAdmin();
    if (_admin.isAdmin) toast('Connecté en administrateur');
  }

  async function adminSignOut() {
    _libRun++;
    await signOutAdmin();
    await _renderHomeAdmin();
    go('home');
  }

  async function copyUid() {
    try {
      await navigator.clipboard.writeText(_admin.uid || '');
      toast('Identifiant copié');
    } catch {
      toast('Copie impossible : sélectionne le texte à la main', 'error');
    }
  }

  // ── Écran Bibliothèque ──

  async function openLibrary() {
    if (!_admin.isAdmin) { toast('Réservé à l\'administrateur', 'error'); return; }
    go('library');
    const saved = localStorage.getItem('hitster_apikey') || '';
    if (isValidApiKey(saved) && !$('lib-api-key').value) $('lib-api-key').value = saved;
    // Réglages repliés quand la clé est déjà là ; ouverts s'il faut la saisir
    _showLibrarySettings(!isValidApiKey($('lib-api-key').value.trim()));
    await _reloadLibrary();
  }

  function _showLibrarySettings(show) {
    $('lib-settings').style.display = show ? '' : 'none';
    document.querySelector('.lib-settings-btn')?.classList.toggle('active', show);
  }

  function toggleLibrarySettings() {
    _showLibrarySettings($('lib-settings').style.display === 'none');
  }

  async function _reloadLibrary() {
    _setLibLoading('Lecture de la bibliothèque…');
    try {
      const { ref, get } = window._fbImports;
      const [pl, songs, settings, artists] = await Promise.all([
        get(ref(getDb(), 'playlists')), get(ref(getDb(), 'songs')), get(ref(getDb(), 'settings')),
        get(ref(getDb(), 'artists')),
      ]);
      _libPlaylists = pl.val() || {};
      _libSongs = songs.val() || {};
      _libArtists = artists.val() || {};
      _libCountry = settings.val()?.country || DEFAULT_COUNTRY;
    } catch (e) {
      console.error('Lecture de la bibliothèque impossible :', e);
      toast('Lecture de la bibliothèque impossible', 'error');
    }
    $('lib-country').value = _libCountry;
    _setLibLoading(null);
    renderLibrary();
  }

  // Pays des joueurs (restrictions régionales des vidéos), enregistré dans /settings/country
  async function saveLibraryCountry() {
    const country = ($('lib-country').value || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) { toast('Code de pays à 2 lettres, par exemple CA', 'error'); return; }
    try {
      const { ref, set } = window._fbImports;
      await set(ref(getDb(), 'settings/country'), country);
      _libCountry = country;
      $('lib-country').value = country;
      toast(`Pays enregistré : ${country}. Resynchronise tes listes pour mettre à jour les vidéos bloquées.`);
    } catch (e) {
      console.error('Enregistrement du pays refusé :', e);
      toast('Enregistrement refusé', 'error');
    }
  }

  function _libApiKey() {
    const key = $('lib-api-key').value.trim();
    if (!isValidApiKey(key)) {
      toast(API_KEY_ERROR, 'error');
      _showLibrarySettings(true);
      $('lib-api-key').focus();
      return null;
    }
    localStorage.setItem('hitster_apikey', key);
    return key;
  }

  function _setLibLoading(msg) {
    $('lib-loading').style.display = msg ? 'flex' : 'none';
    if (msg) $('lib-loading-msg').textContent = msg;
  }

  function _playlistStats(plId) {
    const st = { total: 0, playable: 0, noYear: 0, excluded: 0, unplayable: 0, toCheck: 0 };
    for (const e of Object.values(_libSongs)) {
      if (!e.playlists?.[plId]) continue;
      st.total++;
      if (e.excluded) st.excluded++;
      else if (e.unplayable) st.unplayable++;
      else if (e.year) { st.playable++; if (Game.yearWarning(e)) st.toCheck++; }
      else st.noYear++;
    }
    return st;
  }

  // Chiffres d'une liste (mis à jour seuls pendant une synchro, sans redessiner la carte)
  function _libStatsHtml(id) {
    const p = _libPlaylists[id];
    const st = _playlistStats(id);
    const synced = p.syncedAt
      ? new Date(p.syncedAt).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' })
      : 'jamais';
    const toProcess = Math.max(0, (p.songCount || 0) - st.total);
    const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
    // Pastilles : orange = à régler, gris = pour info. Un clic ouvre les chansons filtrées sur les problèmes.
    const chip = (cls, text) => `<button class="lib-chip ${cls}" onclick="App.openPlaylistSongs('${id}', true)">${text}</button>`;
    const chips = [
      st.toCheck && chip('warn', '⚠ ' + plural(st.toCheck, 'année à vérifier', 'années à vérifier')),
      st.unplayable && chip('warn', '⚠ ' + plural(st.unplayable, 'non jouable', 'non jouables')),
      st.noYear && chip('info', plural(st.noYear, 'sans année', 'sans année')),
      st.excluded && chip('info', plural(st.excluded, 'exclue', 'exclues')),
      toProcess && `<span class="lib-chip info">${plural(toProcess, 'à traiter', 'à traiter')}</span>`,
    ].filter(Boolean);
    return `
      <div class="lib-big"><span class="lib-big-n">${st.playable}</span>
        <span class="lib-big-label">jouable${st.playable > 1 ? 's' : ''} <span class="lib-of">sur ${p.songCount || 0}</span></span></div>
      <div class="lib-chips">${chips.length ? chips.join('') : '<span class="lib-chip ok">✓ Tout est en ordre</span>'}</div>
      <div class="lib-synced">Dernière synchro : ${synced}</div>`;
  }


  function _updateLibraryStats(id) {
    const el = $('lib-stats-' + id);
    if (el && _libPlaylists[id]) el.innerHTML = _libStatsHtml(id);
  }

  function renderLibrary() {
    const ids = Object.keys(_libPlaylists)
      .sort((a, b) => (_libPlaylists[a].name || '').localeCompare(_libPlaylists[b].name || ''));
    if (!ids.length) {
      $('lib-list').innerHTML = `<p class="lib-hint">Aucune liste pour l'instant : colle le lien d'une liste ci-dessus.</p>`;
      return;
    }
    $('lib-list').innerHTML = ids.map(id => {
      const p = _libPlaylists[id];
      return `
        <div class="lib-card">
          <div class="lib-card-head">
            <div class="lib-name">${esc(p.name)}</div>
            <button class="lib-icon" title="Renommer" onclick="App.renameLibraryPlaylist('${id}')">✎</button>
            <button class="lib-icon" title="Supprimer" onclick="App.deleteLibraryPlaylist('${id}')">🗑</button>
          </div>
          <div class="lib-rename" id="lib-rename-${id}" style="display:none;">
            <input type="text" id="lib-rename-input-${id}" maxlength="100" value="${esc(p.name)}"
              onkeydown="if(event.key==='Enter')App.saveLibraryRename('${id}');if(event.key==='Escape')App.cancelLibraryRename('${id}')" />
            <button class="btn-secondary songs-small" onclick="App.saveLibraryRename('${id}')">OK</button>
            <button class="btn-secondary songs-small" onclick="App.cancelLibraryRename('${id}')">Annuler</button>
          </div>
          ${p.ytName && p.ytName !== p.name ? `<div class="lib-ytname">Sur YouTube : ${esc(p.ytName)}</div>` : ''}
          <div id="lib-stats-${id}">${_libStatsHtml(id)}</div>
          <div class="lib-actions">
            <button class="btn-primary lib-main-btn" onclick="App.openPlaylistSongs('${id}')">Chansons</button>
            <button class="btn-secondary lib-main-btn" onclick="App.syncLibraryPlaylist('${id}')">Synchroniser</button>
          </div>
        </div>`;
    }).join('');
  }

  async function addLibraryPlaylist() {
    const apiKey = _libApiKey();
    if (!apiKey) return;
    const plId = _extractPlaylistId($('lib-add-url').value);
    if (!plId || !/^[A-Za-z0-9_-]{10,64}$/.test(plId)) {
      toast('Lien invalide : il doit contenir « list=… »', 'error');
      return;
    }
    if (_libPlaylists[plId]) { toast('Cette liste est déjà dans la bibliothèque'); return; }

    _setLibLoading('Lecture du nom de la liste…');
    const ytName = await YouTube.fetchPlaylistName(plId, apiKey);
    if (!ytName) {
      _setLibLoading(null);
      toast('Liste introuvable : vérifie le lien, la clé, et que la liste est publique ou non répertoriée', 'error');
      return;
    }
    const entry = {
      name: ytName.slice(0, 100), ytName: ytName.slice(0, 100),
      url: `https://www.youtube.com/playlist?list=${plId}`,
      songCount: 0, addedAt: Date.now(), syncedAt: 0,
    };
    try {
      const { ref, set } = window._fbImports;
      await set(ref(getDb(), 'playlists/' + plId), entry);
    } catch (e) {
      console.error('Ajout de liste refusé :', e);
      _setLibLoading(null);
      toast('Ajout refusé : es-tu bien administrateur ?', 'error');
      return;
    }
    _libPlaylists[plId] = entry;
    $('lib-add-url').value = '';
    renderLibrary();
    await syncLibraryPlaylist(plId);
  }

  async function syncLibraryPlaylist(plId) {
    const apiKey = _libApiKey();
    if (!apiKey) return;
    const p = _libPlaylists[plId];
    if (!p) return;
    const run = ++_libRun;
    const label = `« ${p.name} »`;

    // 1. Relire la liste sur YouTube
    _setLibLoading(`${label} : lecture de YouTube…`);
    const { songs, warnings } = await YouTube.fetchPlaylistSongs(plId, apiKey,
      msg => { if (run === _libRun) _setLibLoading(`${label} : ${msg}`); }, _libCountry);
    if (run !== _libRun) return;
    warnings.forEach(w => toast(w, 'error'));
    // Lecture incomplète (erreur YouTube) : on ne retire aucune étiquette par prudence
    const complete = warnings.length === 0;
    if (!songs.length && !complete) { _setLibLoading(null); return; }

    // 2. Étiquettes et corrections locales pour les chansons déjà dans la banque
    const updates = {};
    const ytIds = new Set(songs.map(s => s.id));
    let transferred = 0;
    for (const s of songs) {
      const e = _libSongs[s.id];
      if (!e) continue;
      if (!e.playlists?.[plId]) updates[`songs/${s.id}/playlists/${plId}`] = true;
      if (s.thumb && !e.thumb) updates[`songs/${s.id}/thumb`] = s.thumb;
      // Vidéo jouable ou non dans le lecteur intégré (undefined = état inconnu, on ne touche à rien)
      if (s.unplayable !== undefined && (s.unplayable || null) !== (e.unplayable || null)) {
        updates[`songs/${s.id}/unplayable`] = s.unplayable || null;
      }
      const local = getUserCorrectedYear(s.artist, s.title);
      if (local && e.source !== 'manual') {
        Object.assign(updates, {
          [`songs/${s.id}/year`]: local, [`songs/${s.id}/source`]: 'manual',
          [`songs/${s.id}/status`]: 'ok', [`songs/${s.id}/checkedAt`]: Date.now(),
        });
        transferred++;
      }
    }
    if (complete) {
      for (const [id, e] of Object.entries(_libSongs)) {
        if (e.playlists?.[plId] && !ytIds.has(id)) updates[`songs/${id}/playlists/${plId}`] = null;
      }
    }
    updates[`playlists/${plId}/songCount`] = songs.length;
    updates[`playlists/${plId}/syncedAt`] = Date.now();
    try {
      await _multiUpdate(updates);
    } catch (e) {
      console.error('Synchronisation refusée :', e);
      _setLibLoading(null);
      toast('Synchronisation refusée : es-tu bien administrateur ?', 'error');
      return;
    }
    if (transferred) toast(`${transferred} correction(s) de cet appareil transférée(s)`);
    _updateLibraryStats(plId);

    // 3. Nouvelles chansons : année (correction locale ou MusicBrainz), une par une
    const newSongs = songs.filter(s => !_libSongs[s.id]);
    for (let i = 0; i < newSongs.length; i++) {
      if (run !== _libRun) return;
      const s = newSongs[i];
      _setLibLoading(`${label} : année ${i + 1} / ${newSongs.length}… (une recherche toutes les 2 s)`);
      const local = getUserCorrectedYear(s.artist, s.title);
      const entry = local ? _manualEntry(s, null, local) : _entryFromMB(s, await YouTube.queryMB(s.title, s.artist));
      if (run !== _libRun) return;
      entry.playlists = { [plId]: true };
      if (s.thumb) entry.thumb = s.thumb;
      if (s.unplayable) entry.unplayable = s.unplayable;
      try {
        await _saveEntry(s.id, entry);
      } catch (e) {
        console.error('Enregistrement refusé :', e);
        _setLibLoading(null);
        toast('Enregistrement refusé : es-tu bien administrateur ?', 'error');
        return;
      }
      _libSongs[s.id] = entry;
      _updateLibraryStats(plId);
    }
    _setLibLoading(null);
    toast(`${label} synchronisée${newSongs.length ? ` : ${newSongs.length} nouvelle(s) chanson(s)` : ''}`);
  }

  // Renommer : petit champ dans la carte (une fenêtre du navigateur mettrait la page en pause)
  function renameLibraryPlaylist(plId) {
    const form = $('lib-rename-' + plId);
    if (!form) return;
    form.style.display = 'flex';
    const input = $('lib-rename-input-' + plId);
    input.value = _libPlaylists[plId]?.name || '';
    input.focus();
    input.select();
  }

  function cancelLibraryRename(plId) {
    const form = $('lib-rename-' + plId);
    if (form) form.style.display = 'none';
  }

  async function saveLibraryRename(plId) {
    const p = _libPlaylists[plId];
    const name = ($('lib-rename-input-' + plId)?.value || '').trim().slice(0, 100);
    if (!p) return;
    if (!name) { toast('Le nom ne peut pas être vide', 'error'); return; }
    if (name === p.name) { cancelLibraryRename(plId); return; }
    try {
      await _multiUpdate({ [`playlists/${plId}/name`]: name });
      renderLibrary();
      toast('Liste renommée');
    } catch (e) {
      console.error('Renommage refusé :', e);
      toast('Renommage refusé', 'error');
    }
  }

  async function deleteLibraryPlaylist(plId) {
    const p = _libPlaylists[plId];
    if (!p) return;
    if (!confirm(`Retirer « ${p.name} » de la bibliothèque ?\nLes chansons et leurs années restent dans la banque.`)) return;
    const updates = { [`playlists/${plId}`]: null };
    for (const [id, e] of Object.entries(_libSongs)) {
      if (e.playlists?.[plId]) updates[`songs/${id}/playlists/${plId}`] = null;
    }
    try {
      await _multiUpdate(updates);
      renderLibrary();
      toast('Liste retirée');
    } catch (e) {
      console.error('Suppression refusée :', e);
      toast('Suppression refusée', 'error');
    }
  }

  // Remise à zéro de l'historique : les parties jouées avant cette date sont ignorées
  async function clearHistory() {
    if (!_admin.isAdmin) return;
    if (!confirm('Effacer l\'historique des parties ?\nToutes les chansons retrouveront la même chance d\'être tirées.')) return;
    try {
      const { ref, set, serverTimestamp } = window._fbImports;
      await set(ref(getDb(), 'historyResetAt'), serverTimestamp());
      toast('Historique effacé');
    } catch (e) {
      console.error('Effacement de l\'historique refusé :', e);
      toast('Effacement refusé', 'error');
    }
  }

  // ── Écran des chansons d'une liste ──

  function openPlaylistSongs(plId, onlyIssues = false) {
    _openPlaylistId = plId;
    $('songs-only-issues').checked = !!onlyIssues;
    $('songs-title').textContent = _libPlaylists[plId]?.name || 'Chansons';
    _checkRows = Object.entries(_libSongs)
      .filter(([, e]) => e.playlists?.[plId])
      .sort(([, a], [, b]) => _songOrder(a, b))
      .map(([id, entry], i) => ({ n: i + 1, id, entry }));
    go('songs');
    renderSongChecks();
  }

  // Ordre des chansons d'une liste : chronologique, puis artiste, puis titre.
  // Les chansons sans année vont à la fin.
  function _songOrder(a, b) {
    const ya = a.year || 9999, yb = b.year || 9999;
    if (ya !== yb) return ya - yb;
    const da = Game.displayInfo(a), db = Game.displayInfo(b);
    return da.artist.localeCompare(db.artist, 'fr', { sensitivity: 'base' })
        || da.title.localeCompare(db.title, 'fr', { sensitivity: 'base' });
  }

  function closePlaylistSongs() {
    _libRun++;
    _setCheckLoading(null);
    go('library');
    renderLibrary();
  }

  function _rowStatus(row) {
    if (row.searching) return 'searching';
    if (row.entry.excluded) return 'excluded';
    if (row.entry.unplayable) return 'unplayable';
    if (row.entry.source === 'manual') return 'manual';
    if (row.entry.status === 'ok' && Game.yearWarning(row.entry)) return 'checkyear';
    return row.entry.status;  // ok | notfound | retry
  }

  // Lignes à relancer : 'retry' = bloquées par MusicBrainz (503, délai), 'notfound' = introuvables.
  // Les corrections manuelles et les chansons exclues ne sont jamais relancées.
  function _rowsToRetry(kind) {
    return _checkRows.filter(r => r.entry.status === kind && r.entry.source !== 'manual' && !r.entry.excluded);
  }

  // Bouton « Reprendre les échecs »
  function retryFailedSongs() { return _retrySongs('retry'); }

  // Bouton « Relancer les introuvables » (utile après une amélioration du nettoyage des titres)
  function retryNotFoundSongs() { return _retrySongs('notfound'); }

  async function _retrySongs(kind) {
    if (!_admin.isAdmin) return;
    const run = ++_libRun;
    const todo = _rowsToRetry(kind);
    for (let i = 0; i < todo.length; i++) {
      if (run !== _libRun) return;
      const row = todo[i];
      _setCheckLoading(`MusicBrainz : ${i + 1} / ${todo.length}… (une recherche toutes les 2 s)`);
      row.searching = true;
      _updateCheckRow(row);
      const mb = await YouTube.queryMB(row.entry.title, row.entry.artist);
      row.searching = false;
      if (run !== _libRun) { _updateCheckRow(row); return; }
      const entry = _entryFromMB(_songFromEntry(row.entry), mb, row.entry);
      try {
        await _saveEntry(row.id, entry);
        row.entry = _libSongs[row.id] = entry;
      } catch (e) {
        console.error('Enregistrement refusé :', e);
        toast('Enregistrement refusé : es-tu bien administrateur ?', 'error');
        _updateCheckRow(row);
        break;
      }
      _updateCheckRow(row);
    }
    _setCheckLoading(null);
  }

  async function saveManualYear(n) {
    if (!_admin.isAdmin) return;
    const row = _checkRows.find(r => r.n === n);
    const year = parseInt($('sc-year-' + n)?.value);
    const maxY = new Date().getFullYear();
    if (!row || !year || year < 1900 || year > maxY) { toast(`Année entre 1900 et ${maxY}`, 'error'); return; }
    try {
      const entry = _manualEntry(_songFromEntry(row.entry), row.entry, year);
      await _saveEntry(row.id, entry);
      row.entry = _libSongs[row.id] = entry;
      _updateCheckRow(row);
      toast('Année enregistrée dans la banque');
    } catch (e) {
      console.error('Correction refusée :', e);
      toast('Correction refusée : es-tu bien administrateur ?', 'error');
    }
  }

  // ── Import de corrections d'années ──
  // 1. « Analyser » : aperçu ligne par ligne (année actuelle → nouvelle année), rien n'est écrit.
  // 2. « Appliquer » : les lignes cochées deviennent des corrections manuelles dans la banque.
  let _importItems = [];

  function previewImport() {
    if (!_admin.isAdmin) return;
    _importItems = Game.parseYearCorrections($('lib-import-text').value).map(item => {
      const e = _libSongs[item.id];
      if (!item.error && !e) item.error = 'chanson absente de la banque';
      return { ...item, entry: e || null };
    });
    _renderImportPreview();
  }

  function _renderImportPreview() {
    const box = $('lib-import-preview');
    if (!_importItems.length) { box.innerHTML = '<p class="lib-hint">Aucune ligne à importer.</p>'; return; }
    const rows = _importItems.map((it, i) => {
      const info = it.entry ? Game.displayInfo(it.entry) : null;
      const name = info ? `${esc(info.title)} — ${esc(info.artist)}` : esc(it.comment || it.id);
      if (it.error) {
        return `<div class="imp-row imp-error"><span class="imp-line">L. ${it.line}</span>
          <span class="imp-name">${name}</span><span class="imp-msg">⚠ ${esc(it.error)}</span></div>`;
      }
      const current = it.entry.year || '—';
      const same = it.entry.year === it.year && it.entry.source === 'manual';
      return `<label class="imp-row${it.uncertain ? ' imp-uncertain' : ''}">
          <input type="checkbox" class="imp-check" data-i="${i}" ${it.uncertain || same ? '' : 'checked'} onchange="App.updateImportCount()" />
          <span class="imp-name">${name}${it.comment && info ? `<span class="imp-comment"> · ${esc(it.comment)}</span>` : ''}</span>
          <span class="imp-years">${current} → <b>${it.year}</b>${it.uncertain ? ' <span class="imp-q">?</span>' : ''}</span>
          ${same ? '<span class="imp-msg">déjà corrigée</span>' : ''}
        </label>`;
    }).join('');
    box.innerHTML = `<div class="imp-list">${rows}</div>
      <button class="btn-primary imp-apply" id="lib-import-apply" onclick="App.applyImport()"></button>`;
    updateImportCount();
  }

  function updateImportCount() {
    const n = document.querySelectorAll('.imp-check:checked').length;
    const btn = $('lib-import-apply');
    if (!btn) return;
    btn.textContent = n ? `Appliquer ${n} correction${n > 1 ? 's' : ''}` : 'Coche au moins une ligne';
    btn.disabled = !n;
  }

  async function applyImport() {
    if (!_admin.isAdmin) return;
    const chosen = [...document.querySelectorAll('.imp-check:checked')].map(c => _importItems[+c.dataset.i]);
    let done = 0;
    for (const it of chosen) {
      const prev = _libSongs[it.id];
      if (!prev) continue;
      try {
        const entry = _manualEntry(_songFromEntry(prev), prev, it.year);
        await _saveEntry(it.id, entry);
        _libSongs[it.id] = entry;
        done++;
      } catch (e) {
        console.error('Correction refusée :', it.id, e);
      }
    }
    toast(`${done} correction${done > 1 ? 's' : ''} enregistrée${done > 1 ? 's' : ''}` +
      (done < chosen.length ? ` (${chosen.length - done} refusée${chosen.length - done > 1 ? 's' : ''})` : ''),
      done < chosen.length ? 'error' : 'info');
    $('lib-import-text').value = '';
    $('lib-import-preview').innerHTML = '';
    _importItems = [];
    renderLibrary();
  }

  // « ✓ C'est correct » : l'année signalée est bonne, on retire le badge (verified)
  async function confirmYear(n) {
    if (!_admin.isAdmin) return;
    const row = _checkRows.find(r => r.n === n);
    if (!row) return;
    try {
      await _multiUpdate({ [`songs/${row.id}/verified`]: true });
      row.entry = _libSongs[row.id];
      _updateCheckRow(row);
    } catch (e) {
      console.error('Confirmation refusée :', e);
      toast('Modification refusée', 'error');
    }
  }

  async function toggleExclude(n) {
    if (!_admin.isAdmin) return;
    const row = _checkRows.find(r => r.n === n);
    if (!row) return;
    try {
      await _multiUpdate({ [`songs/${row.id}/excluded`]: row.entry.excluded ? null : true });
      row.entry = _libSongs[row.id];
      _updateCheckRow(row);
    } catch (e) {
      console.error('Exclusion refusée :', e);
      toast('Modification refusée', 'error');
    }
  }

  function _setCheckLoading(msg) {
    $('songs-loading').style.display = msg ? 'flex' : 'none';
    if (msg) $('songs-loading-msg').textContent = msg;
  }

  function _renderCheckRow(row) {
    const e = row.entry;
    const status = _rowStatus(row);
    const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(row.id)}`;
    const line = (k, v) => `<div class="sc-line"><span class="k">${k}</span> ${v}</div>`;

    let details = '';
    if (e.query) details += line('Cherché sur MB :', esc(e.query));
    if (e.source === 'mb' && e.status !== 'retry') {
      details += line('Trouvé sur MB :', e.mbMatch ? esc(e.mbMatch) : 'rien');
      if (e.mbKind) details += line('Sortie retenue :', `${esc(e.mbKind)}${e.mbRelease ? ' « ' + esc(e.mbRelease) + ' »' : ''} (${e.mbYear})`);
    }
    if (e.status === 'retry' && e.error) details += line('Erreur :', esc(e.error));
    if (e.source === 'manual' && e.mbYear) details += line('MusicBrainz disait :', e.mbYear);

    const actions = _admin.isAdmin && status !== 'searching'
      ? `<div class="sc-correct">
           <input type="number" id="sc-year-${row.n}" min="1900" max="${new Date().getFullYear()}" placeholder="Année" value="${e.source === 'manual' ? e.year : ''}" />
           <button class="btn-secondary songs-small" onclick="App.saveManualYear(${row.n})">Corriger</button>
           ${status === 'checkyear' ? `<button class="btn-secondary songs-small" onclick="App.confirmYear(${row.n})">✓ C'est correct</button>` : ''}
           <button class="btn-secondary songs-small" onclick="App.toggleExclude(${row.n})">${e.excluded ? '↩ Réintégrer' : '🚫 Exclure'}</button>
         </div>`
      : '';

    return `
      <div class="song-check st-${status}" id="scrow-${row.n}">
        <div class="sc-head">
          <span class="sc-num">${row.n}</span>
          <a class="sc-yt-title" href="${ytUrl}" target="_blank" rel="noopener">${esc(e.title)}</a>
        </div>
        ${line('Chaîne :', esc(e.artist) || '—')}
        ${details}
        ${_renderArtistType(row)}
        <div class="sc-years">
          <span>Mise en ligne : ${e.uploadYear || '—'}</span>
          <span class="sc-final">Année banque : ${e.year || '—'}</span>
          <span class="sc-badge">${
            status === 'unplayable' ? '⚠ Non jouable : ' + esc(e.unplayable)
            : status === 'checkyear' ? '⚠ Année à vérifier : ' + esc(Game.yearWarning(e))
            : (CHECK_LABELS[status] || status)}</span>
        </div>
        ${actions}
      </div>`;
  }

  function _isIssue(row) {
    const st = _rowStatus(row);
    return st !== 'ok' && st !== 'manual';
  }

  // Met à jour une seule ligne (évite d'effacer une saisie en cours ailleurs)
  function _updateCheckRow(row) {
    const el = $('scrow-' + row.n);
    const hide = $('songs-only-issues').checked && !_isIssue(row);
    if (el) {
      if (hide) el.remove();
      else el.outerHTML = _renderCheckRow(row);
    }
    _renderCheckSummary();
  }

  function renderSongChecks() {
    const rows = $('songs-only-issues').checked ? _checkRows.filter(_isIssue) : _checkRows;
    $('songs-list').innerHTML = rows.length
      ? rows.map(_renderCheckRow).join('')
      : `<p class="lib-hint">Aucune chanson à afficher.</p>`;
    _renderCheckSummary();
  }

  // ── Solo ou groupe (catégorie du bingo) ──
  // Une fiche par artiste dans /artists/<clé> : { name, type: 'solo'|'groupe'|'', source: 'mb'|'manual',
  // status: 'ok'|'notfound'|'retry', mbName, mbType, error, checkedAt }.
  // Les collaborations (« A & B », « A feat. B ») sont des groupes sans recherche.

  const ARTIST_TYPE_LABELS = { solo: '👤 Solo', groupe: '👥 Groupe', '': '❓ Inconnu' };

  function _renderArtistType(row) {
    const a = Game.artistInfo(row.entry, _libArtists);
    if (!a.name) return '';
    const why = a.source === 'collab' ? 'collaboration'
      : a.source === 'manual' ? 'correction manuelle'
      : a.source === 'mb' ? `MusicBrainz${a.rec?.mbName && a.rec.mbName !== a.name ? ' : ' + esc(a.rec.mbName) : ''}${a.rec?.mbType ? ' (' + esc(a.rec.mbType) + ')' : ''}`
      : a.rec?.status === 'notfound' ? 'introuvable sur MB'
      : a.rec?.status === 'retry' ? 'MB indisponible, à reprendre'
      : 'pas encore cherché';
    const btn = (type, label) => `<button class="btn-secondary songs-small${a.type === type ? ' active' : ''}"
        onclick="App.setArtistType(${row.n}, '${type}')">${label}</button>`;
    const buttons = _admin.isAdmin && !row.searching
      ? `${btn('solo', 'Solo')}${btn('groupe', 'Groupe')}` : '';
    return `<div class="sc-artist-type">
        <span class="k">Artiste :</span> ${esc(a.name)}
        <span class="sc-type sc-type-${a.type || 'none'}">${ARTIST_TYPE_LABELS[a.type]}</span>
        <span class="sc-type-why">${why}</span>
        ${buttons}
      </div>`;
  }

  // Artistes de la liste ouverte encore sans type : jamais cherchés, ou bloqués par MB (503)
  function _artistsToFind() {
    const keys = new Map();
    for (const r of _checkRows) {
      if (r.entry.excluded) continue;
      const a = Game.artistInfo(r.entry, _libArtists);
      if (!a.key || a.type || keys.has(a.key)) continue;
      if (!a.rec || a.rec.status === 'retry') keys.set(a.key, a.name);
    }
    return [...keys];
  }

  function _artistSummary() {
    const seen = new Map();
    for (const r of _checkRows) {
      const a = Game.artistInfo(r.entry, _libArtists);
      if (a.key) seen.set(a.key, a.type);
    }
    const n = t => [...seen.values()].filter(v => v === t).length;
    return `<br>🎤 ${seen.size} artistes : 👤 ${n('solo')} solo · 👥 ${n('groupe')} groupes · ❓ ${n('')} inconnus`;
  }

  // Met à jour toutes les lignes d'un même artiste
  function _updateArtistRows(key) {
    for (const r of _checkRows) {
      if (Game.artistKey(Game.displayInfo(r.entry).artist) === key) _updateCheckRow(r);
    }
  }

  // Bouton « Chercher solo / groupe » : une recherche MusicBrainz par artiste (toutes les 2 s)
  async function findArtistTypes() {
    if (!_admin.isAdmin) return;
    const run = ++_libRun;
    const todo = _artistsToFind();
    for (let i = 0; i < todo.length; i++) {
      if (run !== _libRun) return;
      const [key, name] = todo[i];
      _setCheckLoading(`Solo ou groupe : ${i + 1} / ${todo.length} (${name})… une recherche toutes les 2 s`);
      const mb = await YouTube.queryArtistType(name);
      if (run !== _libRun) return;
      const rec = {
        name: name.slice(0, 200),
        type: mb.type,
        source: 'mb',
        status: mb.type ? 'ok' : (mb.error ? 'retry' : 'notfound'),
        mbName: mb.mbName.slice(0, 200),
        mbType: mb.mbType.slice(0, 40),
        error: mb.error.slice(0, 200),
        checkedAt: Date.now(),
      };
      try {
        await _multiUpdate({ ['artists/' + key]: rec });
      } catch (e) {
        console.error('Enregistrement refusé :', e);
        toast('Enregistrement refusé : es-tu bien administrateur ? (règles /artists déployées ?)', 'error');
        break;
      }
      _updateArtistRows(key);
    }
    _setCheckLoading(null);
    _renderCheckSummary();
  }

  // Boutons « Solo » / « Groupe » d'une chanson : correction manuelle pour tout l'artiste
  async function setArtistType(n, type) {
    if (!_admin.isAdmin || !['solo', 'groupe'].includes(type)) return;
    const row = _checkRows.find(r => r.n === n);
    if (!row) return;
    const a = Game.artistInfo(row.entry, _libArtists);
    if (!a.key) return;
    const rec = {
      ...(a.rec || {}),
      name: a.name.slice(0, 200),
      type,
      source: 'manual',
      status: 'ok',
      error: '',
      checkedAt: Date.now(),
    };
    try {
      await _multiUpdate({ ['artists/' + a.key]: rec });
      _updateArtistRows(a.key);
    } catch (e) {
      console.error('Correction refusée :', e);
      toast('Correction refusée : es-tu bien administrateur ? (règles /artists déployées ?)', 'error');
    }
  }

  function _renderCheckSummary() {
    const count = st => _checkRows.filter(r => _rowStatus(r) === st).length;
    const retry = _rowsToRetry('retry').length;
    const notFound = _rowsToRetry('notfound').length;
    $('songs-summary').innerHTML =
      `<b>${_checkRows.length}</b> chansons dans la banque pour cette liste<br>` +
      `✅ ${count('ok')} OK · 🟣 ${count('manual')} corrections · 🟠 ${count('notfound')} introuvables · ` +
      `🔴 ${count('retry')} à reprendre · 🚫 ${count('excluded')} exclues` +
      (count('unplayable') ? ` · ⚠ ${count('unplayable')} non jouables (à remplacer dans la liste YouTube)` : '') +
      (count('checkyear') ? ` · ⚠ ${count('checkyear')} années à vérifier` : '') +
      _artistSummary();
    const toFind = _artistsToFind().length;
    $('songs-admin').innerHTML = _admin.isAdmin
      ? `<button class="btn-secondary songs-small" onclick="App.retryFailedSongs()"${retry ? '' : ' disabled'}>Reprendre les échecs (${retry})</button>
         <button class="btn-secondary songs-small" onclick="App.retryNotFoundSongs()"${notFound ? '' : ' disabled'}>Relancer les introuvables (${notFound})</button>
         <button class="btn-secondary songs-small" onclick="App.findArtistTypes()"${toFind ? '' : ' disabled'}>Chercher solo / groupe (${toFind})</button>`
      : '';
  }

  // Copie la liste en texte tabulé (à coller dans un tableur ou dans le chat)
  async function copySongChecks() {
    if (!_checkRows.length) { toast('Rien à copier', 'error'); return; }
    const header = ['#', 'Titre YouTube', 'Chaîne', 'Mise en ligne', 'MB cherché', 'MB trouvé',
      'Sortie retenue', 'Année MB', 'Année banque', 'Statut', 'Lien'];
    const clean = v => String(v ?? '').replace(/[\t\n]/g, ' ');
    const lines = _checkRows.map(r => {
      const e = r.entry;
      return [
        r.n, e.title, e.artist, e.uploadYear, e.query, e.mbMatch,
        e.mbKind ? `${e.mbKind}${e.mbRelease ? ' « ' + e.mbRelease + ' »' : ''}` : '',
        e.mbYear || '', e.year || '', CHECK_LABELS[_rowStatus(r)] || '',
        `https://www.youtube.com/watch?v=${r.id}`,
      ].map(clean).join('\t');
    });
    try {
      await navigator.clipboard.writeText([header.join('\t'), ...lines].join('\n'));
      toast('Liste copiée !');
    } catch {
      toast('Copie impossible dans ce navigateur', 'error');
    }
  }

  // ── Utils ──────────────────────────────────────────────────
  function esc(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // Init on load
  window.addEventListener('DOMContentLoaded', init);

  // ── Plein écran ─────────────────────────────────────────────
  // Bouton ⛶ (accueil et en-tête de la partie). Pour quitter : le même bouton,
  // Échap sur un ordinateur, ou un balayage depuis le bord sur tablette.
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch (e) {
      toast('Plein écran non disponible sur cet appareil', 'error');
    }
  }

  function _updateFullscreenButtons() {
    const on = !!document.fullscreenElement;
    document.querySelectorAll('.fs-btn').forEach(b => {
      b.textContent = b.classList.contains('fs-btn-game') ? (on ? '✕' : '⛶') : (on ? '✕ Quitter le plein écran' : '⛶ Plein écran');
      b.title = on ? 'Quitter le plein écran' : 'Plein écran';
    });
  }
  document.addEventListener('fullscreenchange', _updateFullscreenButtons);
  // Navigateur sans plein écran (ex. iPhone) : boutons masqués
  if (!document.fullscreenEnabled) document.documentElement.classList.add('no-fullscreen');

  // Roulette de la souris sur une ligne du temps : défilement horizontal.
  // Arrivé au bout (ou si la ligne tient à l'écran), la roulette fait défiler la page normalement.
  document.addEventListener('wheel', e => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;   // zoom, ou pavé tactile déjà horizontal
    const el = e.target.closest?.('.timeline-scroll, .timeline-interactive');
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const atStart = el.scrollLeft <= 0;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    if ((e.deltaY < 0 && atStart) || (e.deltaY > 0 && atEnd)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;   // Firefox compte parfois en lignes
  }, { passive: false });

  return {
    go, showCreate, showJoin, stepWin, startOAuth,
    createGame, joinGame, shareCode, startGame,
    updateCreateCount,
    addLocalPlayer, startLocalGame, localReady,
    drawCard, _place, cancelCard,
    toggleYearCorrection, applyYearCorrection, resultNext,
    toggleInfo, toggleVideo,
    adminSignIn, adminSignOut, copyUid,
    openLibrary, addLibraryPlaylist, syncLibraryPlaylist, renameLibraryPlaylist, deleteLibraryPlaylist,
    saveLibraryRename, cancelLibraryRename, clearHistory, toggleFullscreen, saveLibraryCountry, toggleLibrarySettings,
    openPlaylistSongs, closePlaylistSongs, renderSongChecks, copySongChecks,
    retryFailedSongs, retryNotFoundSongs, saveManualYear, toggleExclude, confirmYear,
    findArtistTypes, setArtistType,
    previewImport, updateImportCount, applyImport,
  };
})();
