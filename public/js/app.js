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
      border:1px solid ${type === 'error' ? 'rgba(248,113,113,0.3)' : 'var(--border-strong)'};
      border-radius:var(--radius-sm);padding:10px 18px;font-size:14px;font-weight:600;
      white-space:nowrap;max-width:90vw;overflow:hidden;text-overflow:ellipsis;`;
    t.textContent = msg;
    _getToastContainer().appendChild(t);
    setTimeout(() => t.remove(), type === 'error' ? 10000 : 2800);
  }

  // ── Init ───────────────────────────────────────────────────
  function init() {
    // Connexion anonyme à Firebase dès l'ouverture de l'app
    initFirebase().then(ok => {
      if (!ok) toast("Erreur de connexion au serveur", "error");
      _renderHomeAdmin();   // bouton « Connexion admin » ou « 📚 Bibliothèque »
    });

    state.myId = sessionStorage.getItem('hitster_id') || Game.makePlayerId();
    sessionStorage.setItem('hitster_id', state.myId);

    // Pré-remplir la clé API depuis localStorage
    const savedKey = localStorage.getItem('hitster_apikey') || '';
    if (isValidApiKey(savedKey)) $('host-api-key').value = savedKey;
    else if (savedKey) localStorage.removeItem('hitster_apikey');  // valeur mémorisée par erreur

    // Initialiser les lignes de playlists
    _renderPlaylistRows();

    // Mettre à jour le label et le bouton selon le mode choisi
    document.querySelectorAll('input[name="game-mode"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const isLocal = radio.value === 'local' && radio.checked;
        $('host-name-label').textContent = isLocal ? 'Ton nom (1er joueur)' : 'Ton nom';
        $('create-btn').textContent = isLocal ? 'Configurer les joueurs →' : 'Créer et inviter ↗';
      });
    });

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
  function showCreate() { go('create'); }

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
    addLocalPlayerRow(state.localSettings?.firstPlayerName || '');
    addLocalPlayerRow('');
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
    $('local-loading').style.display = 'flex';

    let result;
    try {
      result = await YouTube.loadSongs({
        apiKey: s.apiKey,
        accessToken: state.accessToken,
        useLiked: false,
        usePlaylists: false,
        playlistUrls: s.playlistUrls,
        playlistPcts: s.playlistPcts,
        minYear: s.minYear,
        onProgress: msg => { $('local-loading-msg').textContent = msg; },
      });
    } catch (e) {
      $('local-loading').style.display = 'none';
      toast('Erreur de chargement : ' + e.message, 'error');
      return;
    }

    $('local-loading').style.display = 'none';
    if (result.warnings?.length) result.warnings.forEach(w => toast(w, 'error'));
    if (!result.songs.length) {
      toast('Aucune chanson chargée. Ajoute au moins une playlist.', 'error');
      return;
    }

    const hostId = Game.makePlayerId();
    let gs = Game.createGameState({
      hostId,
      hostName: names[0],
      winScore: s.winScore,
      songs: result.songs,
      showInfo: s.showInfo,
      showVideo: s.showVideo,
      listenSec: s.listenSec,
    });
    for (let i = 1; i < names.length; i++) {
      gs = Game.addPlayer(gs, Game.makePlayerId(), names[i]);
    }
    gs.status = 'playing';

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

    showPhase('wait');
    $('wait-avatar').textContent = (currentPlayer?.name || '?')[0].toUpperCase();
    $('wait-avatar').style.borderColor = currentPlayer?.color || 'var(--border-strong)';
    $('wait-text').textContent = "c'est ton tour !";
    $('local-ready-btn').style.display = 'block';
    $('wait-timeline-preview').style.display = 'none';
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
    let song = Game.getCurrentSong(gs);
    const me = gs.players[state.myId];
    if (!song || !me) return;

    const userYear = getUserCorrectedYear(song.artist, song.title);
    if (userYear) {
      song = { ...song, year: userYear };
      gs.songs[gs.songIndex] = song;
      state.mbYearPromise = null;
    } else if (state.mbYearPromise) {
      const mbYear = await Promise.race([
        state.mbYearPromise,
        new Promise(r => setTimeout(() => r(null), 3000)),
      ]);
      state.mbYearPromise = null;
      if (mbYear && mbYear !== song.year) {
        song = { ...song, year: mbYear };
        gs.songs[gs.songIndex] = song;
      }
    }

    const correct = Game.checkPlacement(me.timeline || [], song, position);
    state.lastPlacement = { position, song, oldTimeline: me.timeline || [], correct, playerId: state.myId };
    const newState = Game.applyResult(gs, state.myId, song, correct);
    state.gameState = newState;

    showResult(gs, song, correct, me.timeline || []);

    // Mode local : le bouton "Continuer" gère l'avance, pas de timer
  }

  // ── Playlist rows ──────────────────────────────────────────
  const PL_DATA_KEY = 'hitster_playlist_data';

  function _renderPlaylistRows() {
    let data = [];
    try { data = JSON.parse(localStorage.getItem(PL_DATA_KEY) || '[]'); } catch {}
    // Compat ancien format (textarea)
    if (!data.length) {
      const oldUrls = (localStorage.getItem('hitster_playlist_urls') || '').split('\n').map(u => u.trim()).filter(Boolean);
      if (oldUrls.length) data = oldUrls.map(url => ({ url, pct: Math.round(100 / oldUrls.length) }));
    }
    if (!data.length) data = [{ url: '', pct: 100 }];
    $('playlist-rows').innerHTML = '';
    data.forEach(({ url, pct }) => _addPlaylistRowEl(url, pct));
    _updatePlaylistTotal();
  }

  function _extractPlaylistId(rawUrl) {
    try {
      const u = new URL(rawUrl.trim());
      return u.searchParams.get('list') || null;
    } catch { return null; }
  }

  function _addPlaylistRowEl(url = '', pct = null) {
    const container = $('playlist-rows');
    const count = container.children.length;
    const defaultPct = pct ?? Math.round(100 / (count + 1));

    const wrap = document.createElement('div');
    wrap.className = 'playlist-row-wrap';

    const row = document.createElement('div');
    row.className = 'playlist-row';
    row.innerHTML = `<input type="text" class="pl-url" placeholder="https://...?list=PL…"
        value="${esc(url)}"
        style="flex:1;min-width:0;background:var(--surface2);border:1px solid var(--border);
          border-radius:var(--radius-sm);color:var(--text);padding:8px 10px;
          font-size:11px;font-family:'DM Mono',monospace;" />
      <input type="number" class="pl-pct" value="${defaultPct}" min="1" max="100"
        oninput="App.updatePlaylistTotal()"
        style="width:54px;text-align:center;font-family:'DM Mono',monospace;font-size:13px;" />
      <span style="font-size:13px;color:var(--text-dim);flex-shrink:0;">%</span>
      <button class="btn-remove" onclick="this.closest('.playlist-row-wrap').remove();App.updatePlaylistTotal()">✕</button>`;

    const nameEl = document.createElement('div');
    nameEl.className = 'pl-name';
    nameEl.style.cssText = 'font-size:11px;color:var(--text-dim);padding:2px 2px 4px;min-height:16px;';

    wrap.appendChild(row);
    wrap.appendChild(nameEl);
    container.appendChild(wrap);

    const urlInput = row.querySelector('.pl-url');

    async function _fetchAndShowName() {
      App.updatePlaylistTotal();
      const plId = _extractPlaylistId(urlInput.value);
      if (!plId) { nameEl.textContent = ''; return; }
      const apiKey = ($('host-api-key') || {}).value?.trim();
      if (!isValidApiKey(apiKey)) { nameEl.textContent = ''; return; }
      nameEl.textContent = '…';
      const title = await YouTube.fetchPlaylistName(plId, apiKey);
      nameEl.textContent = title || '';
    }

    let _debounceTimer;
    urlInput.addEventListener('input', () => {
      clearTimeout(_debounceTimer);
      _debounceTimer = setTimeout(_fetchAndShowName, 600);
    });

    if (url) _fetchAndShowName();

    _updatePlaylistTotal();
  }

  function addPlaylistRow() {
    if ($('playlist-rows').children.length >= 6) { toast('Maximum 6 playlists', 'error'); return; }
    _addPlaylistRowEl('', null);
    $('playlist-rows').lastElementChild.querySelector('.pl-url').focus();
  }

  function updatePlaylistTotal() { _updatePlaylistTotal(); }

  function _updatePlaylistTotal() {
    const total = Array.from(document.querySelectorAll('.pl-pct'))
      .reduce((s, el) => s + (parseInt(el.value) || 0), 0);
    const el = $('playlist-total-pct');
    const note = $('playlist-pct-note');
    if (!el) return;
    el.textContent = total;
    el.style.color = total === 100 ? 'var(--text)' : 'var(--accent)';
    if (note) note.textContent = total !== 100 ? '→ normalisé à 100%' : '';
  }

  function _getPlaylistData() {
    return Array.from(document.querySelectorAll('.playlist-row')).map(row => ({
      url: row.querySelector('.pl-url')?.value.trim() || '',
      pct: parseInt(row.querySelector('.pl-pct')?.value) || 0,
    })).filter(d => d.url);
  }

  // ── Create game ────────────────────────────────────────────
  async function createGame() {
    const name = $('host-name').value.trim();
    const apiKey = $('host-api-key').value.trim();
    const mode = document.querySelector('input[name="game-mode"]:checked')?.value || 'multi';
    if (apiKey && !isValidApiKey(apiKey)) { toast(API_KEY_ERROR, 'error'); return; }

    if (mode === 'local') {
      const plData = _getPlaylistData();
      if (plData.length) localStorage.setItem(PL_DATA_KEY, JSON.stringify(plData));
      state.localSettings = {
        apiKey,
        playlistUrls: plData.map(d => d.url).join('\n'),
        playlistPcts: plData.map(d => d.pct),
        winScore: parseInt($('win-val').textContent) || 10,
        showInfo: $('opt-show-info').checked,
        showVideo: $('opt-show-video').checked,
        listenSec: parseInt($('opt-listen-sec').value) || 30,
        minYear: parseInt($('opt-min-year').value) || 1950,
        firstPlayerName: name,
      };
      state.apiKey = apiKey;
      if (apiKey) localStorage.setItem('hitster_apikey', apiKey);
      renderLocalSetup();
      go('local-setup');
      return;
    }

    if (!name) { toast('Entre ton prénom', 'error'); return; }

    state.myId = state.myId || Game.makePlayerId();

    // Connexion Firebase obligatoire : les règles de la base exigent l'identifiant de l'hôte
    if (!(await initFirebase()) || !getUid()) {
      toast('Connexion au serveur impossible, réessaie plus tard', 'error');
      return;
    }
    const code = await _findFreeCode();
    if (!code) { toast('Impossible de réserver un code de partie, réessaie', 'error'); return; }
    state.gameCode = code;
    state.winScore = parseInt($('win-val').textContent) || 10;

    go('lobby');
    $('lobby-code').textContent = code;
    $('loading-songs').style.display = 'flex';
    $('start-btn').style.display = 'none';
    $('lobby-waiting').style.display = 'none';

    // Load songs
    // Mémorise la clé API pour la résolution des vidéos pendant la partie
    state.apiKey = apiKey;
    if (apiKey) localStorage.setItem('hitster_apikey', apiKey);
    const plData = _getPlaylistData();
    if (plData.length) localStorage.setItem(PL_DATA_KEY, JSON.stringify(plData));

    const result = await YouTube.loadSongs({
      apiKey,
      accessToken: state.accessToken,
      useLiked: false,
      usePlaylists: false,
      playlistUrls: plData.map(d => d.url).join('\n'),
      playlistPcts: plData.map(d => d.pct),
      minYear: parseInt($('opt-min-year').value) || 1950,
      onProgress: msg => { $('loading-msg').textContent = msg; },
    });
    const songs = result.songs;

    $('loading-songs').style.display = 'none';

    // Afficher les avertissements playlist
    if (result.warnings?.length) {
      result.warnings.forEach(w => toast(w, 'error'));
    }

    if (!songs.length) {
      toast('Aucune chanson chargée. Ajoute au moins une playlist publique dans le formulaire.', 'error');
      return;
    }

    // Create Firebase state
    const gs = Game.createGameState({
      hostId: state.myId,
      hostUid: getUid(),
      hostName: name,
      winScore: state.winScore,
      songs,
      showInfo: $('opt-show-info').checked,
      showVideo: $('opt-show-video').checked,
      listenSec: parseInt($('opt-listen-sec').value) || 30,
    });
    if (apiKey) gs.apiKey = apiKey; // partagé avec tous les joueurs via Firebase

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
      const code = Game.makeCode();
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
    if (!name) { toast('Entre ton prénom', 'error'); return; }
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
        if (state.gameState.apiKey) state.apiKey = state.gameState.apiKey;
        onStateUpdate(state.gameState);
      });
    });
  }

  function onStateUpdate(gs) {
    const currentScreen = document.querySelector('.screen.active')?.id;
    const inResultPhase = $('phase-result')?.style.display !== 'none';

    if (gs.status === 'lobby' && currentScreen === 'screen-lobby') {
      renderLobby(gs);
    } else if (gs.status === 'playing' && currentScreen !== 'screen-game') {
      go('game');
      renderGame(gs);
    } else if (gs.status === 'playing') {
      const isMyTurn = Game.getCurrentPlayerId(gs) === state.myId;
      if (inResultPhase) {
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
      await update(ref(db, 'games/' + state.gameCode), { status: 'playing' });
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

    if (!isMyTurn) {
      showPhase('wait');
      const initials = (currentPlayer?.name || '?')[0].toUpperCase();
      $('wait-avatar').textContent = initials;
      $('wait-avatar').style.borderColor = currentPlayer?.color || 'var(--border-strong)';
      renderTimelineMini($('timeline-mini-wait'), me?.timeline || []);
    } else {
      // My turn — show draw phase
      showPhase('draw');
      const tl = me?.timeline || [];
      const earned = tl.filter(c => !c.isAnchor).length;
      $('tl-count').textContent = earned;
      $('tl-s').textContent = earned > 1 ? 's' : '';
      renderTimelineScroll($('timeline-display'), tl);
    }
  }

  function showPhase(name) {
    ['wait', 'draw', 'place', 'result'].forEach(p => {
      const el = $('phase-' + p);
      if (el) el.style.display = p === name ? 'flex' : 'none';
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
    const frame = $('yt-frame');
    if (frame) frame.src = '';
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
      });
    });
    showPhase('draw');
  }

  // ── Draw card ──────────────────────────────────────────────
  async function drawCard() {
    let gs = state.gameState;
    let song = Game.getCurrentSong(gs);
    if (!song) { toast('Plus de chansons !', 'error'); return; }

    // Pré-vérifie MB pour les chansons dont l'année vient de l'upload YouTube (peu fiable)
    while (song.yearSource === 'upload') {
      const mbYear = await Promise.race([
        YouTube.lookupYearMB(song.title, song.artist),
        new Promise(r => setTimeout(() => r(null), 3000)),
      ]);
      if (mbYear) {
        song = { ...song, year: mbYear };
        gs = { ...gs };
        gs.songs[gs.songIndex] = song;
        state.gameState = gs;
        break;
      }
      // MB introuvable → passer à la chanson suivante silencieusement
      const newIndex = (gs.songIndex || 0) + 1;
      gs = { ...gs, songIndex: newIndex };
      state.gameState = gs;
      if (!state.localMode) {
        const idx = newIndex;
        waitForFirebase(async () => {
          const { ref, update } = window._fbImports;
          await update(ref(getDb(), 'games/' + state.gameCode), { songIndex: idx });
        });
      }
      song = Game.getCurrentSong(gs);
      if (!song) { toast('Plus de chansons !', 'error'); return; }
    }

    showPhase('place');
    startListenTimer(gs.listenSec || 90);

    // Appliquer les options définies à la création
    toggleInfo(gs.showInfo !== false);
    toggleVideo(gs.showVideo !== false);

    // Song card
    $('sc-title').textContent = song.title;
    $('sc-artist').textContent = song.artist || '—';
    const thumb = $('sc-thumb');
    if (!gs.showInfo && song.thumb) {
      thumb.innerHTML = `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-dim);font-size:24px;">♪</div>`;
    } else {
      thumb.innerHTML = song.thumb
        ? `<img src="${song.thumb}" onerror="this.style.display='none'" />`
        : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-dim);font-size:24px;">♪</div>`;
    }

    // Render interactive timeline
    const me = gs.players[state.myId];
    renderTimelineInteractive($('timeline-interactive'), me?.timeline || [], song);

    // Résolution de l'ID YouTube (peut être null pour les chansons du catalogue)
    const wrap = $('yt-wrap');
    const frame = $('yt-frame');
    frame.src = '';
    wrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;gap:10px;height:60px;color:var(--text-muted);font-size:13px;">
      <div class="spinner"></div> Chargement de la vidéo…
    </div>`;

    const apiKey = state.apiKey || localStorage.getItem('hitster_apikey') || '';

    // Lance la recherche MusicBrainz en arrière-plan pendant que le joueur écoute
    state.mbYearPromise = YouTube.lookupYearMB(song.title, song.artist);

    const videoId = await YouTube.resolveVideoId(song, apiKey);

    if (videoId) {
      const start = 30;
      wrap.innerHTML = `<iframe id="yt-frame" allow="autoplay; encrypted-media" allowfullscreen style="display:block;width:100%;height:180px;border:none;"></iframe>`;
      $('yt-frame').src = `https://www.youtube.com/embed/${videoId}?autoplay=1&start=${start}&end=${start + (gs.listenSec || 30)}&rel=0`;
    } else {
      wrap.innerHTML = `<div style="display:flex;align-items:center;justify-content:center;height:60px;color:var(--text-dim);font-size:13px;font-style:italic;">
        Vidéo non disponible — écoute sur YouTube Music 🎵
      </div>`;
    }
  }

  // ── Timeline renderers ─────────────────────────────────────

  // Regroupe les cartes triées par année (même année → même groupe)
  function groupByYear(sorted) {
    const groups = [];
    let idx = 0;
    for (const c of sorted) {
      const last = groups[groups.length - 1];
      if (last && last.year === c.year) {
        last.cards.push(c);
      } else {
        groups.push({ year: c.year, cards: [c], startIndex: idx });
      }
      idx++;
    }
    return groups;
  }

  function renderTimelineScroll(container, timeline) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    if (!sorted.length) {
      container.innerHTML = `<div style="font-size:13px;color:var(--text-dim);padding:8px 0;">Timeline vide</div>`;
      return;
    }
    const groups = groupByYear(sorted);
    container.innerHTML = groups.map((g, i) => `
      ${i > 0 ? '<div class="tl-line"></div>' : ''}
      <div class="tl-card${g.cards[0].isAnchor ? ' anchor-card' : ''}">
        <div class="tl-year">${g.year}</div>
        ${g.cards.map(c => `<div class="tl-title">${c.isAnchor ? 'Départ' : esc(c.title)}</div>`).join('')}
      </div>
    `).join('');
  }

  function renderTimelineMini(container, timeline) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    if (!sorted.length) {
      container.innerHTML = `<div style="font-size:12px;color:var(--text-dim);">Vide</div>`;
      return;
    }
    const groups = groupByYear(sorted);
    container.innerHTML = groups.map((g, i) => `
      ${i > 0 ? '<div class="tl-line"></div>' : ''}
      <div class="tl-card-mini${g.cards[0].isAnchor ? ' anchor-card' : ''}">${g.year}</div>
    `).join('');
  }

  function renderTimelineInteractive(container, timeline, _song) {
    const sorted = [...timeline].sort((a, b) => a.year - b.year);
    let html = '';

    if (sorted.length === 0) {
      html = `<div class="tl-slot" onclick="App._place(0)">+</div>`;
    } else {
      const groups = groupByYear(sorted);
      html += `<div class="tl-slot" onclick="App._place(0)">+</div>`;
      groups.forEach(g => {
        html += `<div class="tl-line"></div>`;
        html += `<div class="tl-card${g.cards[0].isAnchor ? ' anchor-card' : ''}">`;
        html += `<div class="tl-year">${g.year}</div>`;
        g.cards.forEach(c => {
          html += `<div class="tl-title">${c.isAnchor ? 'Départ' : esc(c.title)}</div>`;
        });
        html += `</div>`;
        html += `<div class="tl-line"></div>`;
        // Le slot après ce groupe pointe après toutes ses cartes
        html += `<div class="tl-slot" onclick="App._place(${g.startIndex + g.cards.length})">+</div>`;
      });
    }

    container.innerHTML = html;
  }

  // ── Place card ─────────────────────────────────────────────
  async function _place(position) {
    if (state.localMode) { await _placeLocal(position); return; }
    clearListenTimer();
    const gs = state.gameState;
    let song = Game.getCurrentSong(gs);
    const me = gs.players[state.myId];
    if (!song || !me) return;

    // Correction manuelle sauvegardée en priorité sur MusicBrainz
    const userYear = getUserCorrectedYear(song.artist, song.title);
    if (userYear) {
      song = { ...song, year: userYear };
      gs.songs[gs.songIndex] = song;
      state.mbYearPromise = null;
    } else if (state.mbYearPromise) {
      const mbYear = await Promise.race([
        state.mbYearPromise,
        new Promise(r => setTimeout(() => r(null), 3000)),
      ]);
      state.mbYearPromise = null;
      if (mbYear && mbYear !== song.year) {
        song = { ...song, year: mbYear };
        gs.songs[gs.songIndex] = song;
      }
    }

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
    const frame = $('yt-frame');
    if (frame) frame.src = '';

    // Bouton Continuer
    $('result-next-btn').style.display = 'block';

    // Réinitialiser le widget de correction
    $('year-correction-wrap').style.display = 'flex';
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

    $('result-song').innerHTML = `
      <div style="width:44px;height:44px;border-radius:var(--radius-sm);overflow:hidden;flex-shrink:0;background:var(--surface2);">
        ${song.thumb ? `<img src="${song.thumb}" style="width:100%;height:100%;object-fit:cover">` : ''}
      </div>
      <div>
        <div style="font-size:14px;font-weight:700;">${esc(song.title)}</div>
        <div style="font-size:12px;color:var(--text-muted);">${esc(song.artist || '')} · ${song.year}</div>
      </div>
    `;

    const newTimeline = correct
      ? [...oldTimeline, { id: song.id, title: song.title, artist: song.artist, year: song.year }]
      : oldTimeline;
    renderTimelineScroll($('timeline-result'), newTimeline);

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

  function saveYearCorrection(artist, title, year) {
    const c = getYearCorrections();
    c[`${artist}|||${title}`] = year;
    localStorage.setItem(YEAR_CORRECTIONS_KEY, JSON.stringify(c));
  }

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

  function applyYearCorrection() {
    const newYear = parseInt($('year-correction-input').value);
    if (!newYear || newYear < 1950 || newYear > new Date().getFullYear()) {
      toast('Année invalide', 'error'); return;
    }

    const lp = state.lastPlacement;
    if (!lp) { toast('Aucun placement à corriger', 'error'); return; }

    saveYearCorrection(lp.song.artist, lp.song.title, newYear);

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
    renderTimelineScroll($('timeline-result'), newTimeline);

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
  function renderWin(gs) {
    go('win');
    const winner = gs.players[gs.winnerId];
    $('win-name').textContent = winner ? winner.name : '?';
    $('win-subtitle').textContent = `gagne la partie avec ${winner?.score || 0} cartes !`;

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
  };

  // ── Fiches de banque ──

  // Garde les champs propres à la bibliothèque lors du remplacement d'une fiche
  function _withExtras(entry, previous) {
    if (previous?.playlists) entry.playlists = previous.playlists;
    if (previous?.thumb) entry.thumb = previous.thumb;
    if (previous?.excluded) entry.excluded = true;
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
      let obj = parts[0] === 'songs' ? _libSongs : parts[0] === 'playlists' ? _libPlaylists : null;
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
    await _reloadLibrary();
  }

  async function _reloadLibrary() {
    _setLibLoading('Lecture de la bibliothèque…');
    try {
      const { ref, get } = window._fbImports;
      const [pl, songs] = await Promise.all([get(ref(getDb(), 'playlists')), get(ref(getDb(), 'songs'))]);
      _libPlaylists = pl.val() || {};
      _libSongs = songs.val() || {};
    } catch (e) {
      console.error('Lecture de la bibliothèque impossible :', e);
      toast('Lecture de la bibliothèque impossible', 'error');
    }
    _setLibLoading(null);
    renderLibrary();
  }

  function _libApiKey() {
    const key = $('lib-api-key').value.trim();
    if (!isValidApiKey(key)) { toast(API_KEY_ERROR, 'error'); return null; }
    localStorage.setItem('hitster_apikey', key);
    return key;
  }

  function _setLibLoading(msg) {
    $('lib-loading').style.display = msg ? 'flex' : 'none';
    if (msg) $('lib-loading-msg').textContent = msg;
  }

  function _playlistStats(plId) {
    const st = { total: 0, playable: 0, noYear: 0, excluded: 0 };
    for (const e of Object.values(_libSongs)) {
      if (!e.playlists?.[plId]) continue;
      st.total++;
      if (e.excluded) st.excluded++;
      else if (e.year) st.playable++;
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
    return `<div class="sc-line">${p.songCount || 0} chansons sur YouTube · <b>${st.playable} jouables</b>` +
      `${st.noYear ? ` · ${st.noYear} sans année` : ''}${st.excluded ? ` · ${st.excluded} exclues` : ''}` +
      `${toProcess ? ` · ${toProcess} à traiter` : ''}</div>
      <div class="sc-line"><span class="k">Dernière synchro :</span> ${synced}</div>`;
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
          <div class="lib-name">${esc(p.name)}</div>
          <div class="lib-rename" id="lib-rename-${id}" style="display:none;">
            <input type="text" id="lib-rename-input-${id}" maxlength="100" value="${esc(p.name)}"
              onkeydown="if(event.key==='Enter')App.saveLibraryRename('${id}');if(event.key==='Escape')App.cancelLibraryRename('${id}')" />
            <button class="btn-secondary songs-small" onclick="App.saveLibraryRename('${id}')">OK</button>
            <button class="btn-secondary songs-small" onclick="App.cancelLibraryRename('${id}')">Annuler</button>
          </div>
          ${p.ytName && p.ytName !== p.name ? `<div class="sc-line"><span class="k">Sur YouTube :</span> ${esc(p.ytName)}</div>` : ''}
          <div id="lib-stats-${id}">${_libStatsHtml(id)}</div>
          <div class="lib-actions">
            <button class="btn-secondary songs-small" onclick="App.openPlaylistSongs('${id}')">Chansons</button>
            <button class="btn-secondary songs-small" onclick="App.syncLibraryPlaylist('${id}')">Synchroniser</button>
            <button class="btn-secondary songs-small" onclick="App.renameLibraryPlaylist('${id}')">Renommer</button>
            <button class="btn-secondary songs-small" onclick="App.deleteLibraryPlaylist('${id}')">Supprimer</button>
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
      msg => { if (run === _libRun) _setLibLoading(`${label} : ${msg}`); });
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

  // ── Écran des chansons d'une liste ──

  function openPlaylistSongs(plId) {
    _openPlaylistId = plId;
    $('songs-title').textContent = _libPlaylists[plId]?.name || 'Chansons';
    _checkRows = Object.entries(_libSongs)
      .filter(([, e]) => e.playlists?.[plId])
      .sort(([, a], [, b]) => (a.title || '').localeCompare(b.title || ''))
      .map(([id, entry], i) => ({ n: i + 1, id, entry }));
    go('songs');
    renderSongChecks();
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
    if (row.entry.source === 'manual') return 'manual';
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
        <div class="sc-years">
          <span>Mise en ligne : ${e.uploadYear || '—'}</span>
          <span class="sc-final">Année banque : ${e.year || '—'}</span>
          <span class="sc-badge">${CHECK_LABELS[status] || status}</span>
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

  function _renderCheckSummary() {
    const count = st => _checkRows.filter(r => _rowStatus(r) === st).length;
    const retry = _rowsToRetry('retry').length;
    const notFound = _rowsToRetry('notfound').length;
    $('songs-summary').innerHTML =
      `<b>${_checkRows.length}</b> chansons dans la banque pour cette liste<br>` +
      `✅ ${count('ok')} OK · 🟣 ${count('manual')} corrections · 🟠 ${count('notfound')} introuvables · ` +
      `🔴 ${count('retry')} à reprendre · 🚫 ${count('excluded')} exclues`;
    $('songs-admin').innerHTML = _admin.isAdmin
      ? `<button class="btn-secondary songs-small" onclick="App.retryFailedSongs()"${retry ? '' : ' disabled'}>Reprendre les échecs (${retry})</button>
         <button class="btn-secondary songs-small" onclick="App.retryNotFoundSongs()"${notFound ? '' : ' disabled'}>Relancer les introuvables (${notFound})</button>`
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

  return {
    go, showCreate, showJoin, stepWin, startOAuth,
    createGame, joinGame, shareCode, startGame,
    addPlaylistRow, updatePlaylistTotal,
    addLocalPlayer, startLocalGame, localReady,
    drawCard, _place, cancelCard,
    toggleYearCorrection, applyYearCorrection, resultNext,
    toggleInfo, toggleVideo,
    adminSignIn, adminSignOut, copyUid,
    openLibrary, addLibraryPlaylist, syncLibraryPlaylist, renameLibraryPlaylist, deleteLibraryPlaylist,
    saveLibraryRename, cancelLibraryRename,
    openPlaylistSongs, closePlaylistSongs, renderSongChecks, copySongChecks,
    retryFailedSongs, retryNotFoundSongs, saveManualYear, toggleExclude,
  };
})();
