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
  const GAME_KIND_KEY = 'hitster_game_kind';        // 'hitster' (ligne du temps) ou 'bingo'
  const BINGO_PREFS_KEY = 'hitster_bingo_prefs';    // { face, answerSec, jokerEvery }
  // Noms des joueurs de la dernière partie « Même écran » (pré-remplis la fois suivante)
  const LOCAL_PLAYERS_KEY = 'hitster_local_players';

  // Grand écran (laptop, tablette à l'horizontale), dans les deux modes : tous les joueurs
  // en rangées fixes, zone d'action au-dessus du joueur en cours (voir _renderLocalRows)
  function _isBoardWide() {
    return !!state.gameState && window.matchMedia('(min-width: 1000px)').matches;
  }

  // « Chacun son écran » : la musique joue toujours sur l'appareil qui a créé la partie
  // (le grand écran branché au haut-parleur), jamais sur les téléphones.
  // Reconnu par l'appareil (le joueur hôte de cet onglet), pas par le compte : l'admin connecté
  // avec Google a le même compte sur son laptop et sa tablette.
  function _isMusicDevice(gs = state.gameState) {
    return !state.localMode && !!gs?.players?.[state.myId]?.isHost;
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
    if (screen !== 'bingo' && state.bingoMusicOn) _stopBingoVideo();   // la musique du bingo continue après la révélation
    if (screen !== 'draw' && state.draw) { _stopDrawVideo(); _stopDrawTimer(); }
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
        if (_gameKind() === 'hitster') $('create-btn').textContent = isLocal ? 'Configurer les joueurs →' : 'Créer et inviter ↗';
      });
    });

    // Mode de jeu de la dernière partie créée (« Chacun son écran » ou « Même écran »)
    const savedMode = localStorage.getItem(GAME_MODE_KEY);
    const modeRadio = document.querySelector(`input[name="game-mode"][value="${savedMode}"]`);
    if (modeRadio) {
      modeRadio.checked = true;
      modeRadio.dispatchEvent(new Event('change'));   // met à jour l'étiquette et le bouton
    }

    // Jeu et réglages du bingo de la dernière partie créée
    const savedKind = localStorage.getItem(GAME_KIND_KEY);
    const kindRadio = document.querySelector(`input[name="game-kind"][value="${savedKind}"]`);
    if (kindRadio) kindRadio.checked = true;
    try {
      const bp = JSON.parse(localStorage.getItem(BINGO_PREFS_KEY) || '{}');
      // Choix enregistré avant la face B intermédiaires : l'ancienne B (experts) est devenue C,
      // l'ancienne C (classique) est devenue D
      if (bp.faceVer !== 2) bp.face = { B: 'C', C: 'D' }[bp.face] || bp.face;
      const faceRadio = document.querySelector(`input[name="bingo-face"][value="${bp.face}"]`);
      if (faceRadio) faceRadio.checked = true;
      if (bp.answerSec) $('opt-bingo-sec').value = bp.answerSec;
      if (bp.jokerEvery) $('opt-bingo-joker').value = bp.jokerEvery;
      if (Bingo.JOKER_MODES.includes(bp.jokerMode)) $('opt-bingo-joker-mode').value = bp.jokerMode;
      if (bp.musicStop !== undefined) $('opt-bingo-music').value = bp.musicStop ? 'stop' : 'continue';
    } catch {}
    onBingoJokerModeChange();
    onGameKindChange();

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
    // Curseur dans le code ; arrivé par un lien (code déjà rempli), dans le nom s'il manque.
    // Appelé directement dans le clic, sinon le téléphone n'ouvre pas le clavier.
    const field = prefillCode && !$('join-name').value.trim() ? $('join-name') : $('join-code');
    field.focus();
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

  // ── Bingo musical ──────────────────────────────────────────
  // Logique pure dans bingo.js. L'appareil qui crée la partie (tablette ou laptop) est
  // l'écran de gestion : il n'est pas un joueur. Chaque joueur rejoint avec son téléphone.

  // 'hitster' (ligne du temps), 'bingo' (bingo musical) ou 'draw' (tirage de cartes pour un bingo physique)
  function _gameKind() {
    const v = document.querySelector('input[name="game-kind"]:checked')?.value;
    return v === 'bingo' || v === 'draw' ? v : 'hitster';
  }

  // Affiche les réglages du jeu choisi dans le formulaire de création
  function onGameKindChange() {
    const kind = _gameKind();
    const timeline = kind === 'hitster';
    document.querySelectorAll('#screen-create .cs-name, #screen-create .cs-mode, #screen-create .cs-win, #screen-create .cs-options')
      .forEach(el => { el.style.display = timeline ? '' : 'none'; });
    document.querySelector('#screen-create .cs-bingo').style.display = kind === 'bingo' ? '' : 'none';
    document.querySelector('#screen-create .cs-draw').style.display = kind === 'draw' ? '' : 'none';
    const isLocal = document.querySelector('input[name="game-mode"]:checked')?.value === 'local';
    $('create-btn').textContent = kind === 'bingo' ? 'Créer le bingo ↗'
      : kind === 'draw' ? 'Commencer le tirage →'
      : (isLocal ? 'Configurer les joueurs →' : 'Créer et inviter ↗');
    localStorage.setItem(GAME_KIND_KEY, kind);
    onBingoFaceChange();
  }

  function _bingoFaceChoice() {
    const v = document.querySelector('input[name="bingo-face"]:checked')?.value;
    return Bingo.FACE_IDS.includes(v) ? v : 'A';
  }

  // Changement de face : en face classique (D), les listes 🎻 passent en tête (les cases cochées restent)
  function onBingoFaceChange() {
    if ($('create-playlists')?.querySelector('.create-pl-box')) _renderCreatePlaylists();
    else _updateBingoFaceWarning();
  }

  // Avertissement (sans blocage) : face classique sans liste 🎻, ou autre face avec une liste 🎻
  function _updateBingoFaceWarning(selection = _getCreateSelection().selection) {
    const el = $('bingo-face-warn');
    if (!el) return;
    let msg = '';
    if (_gameKind() === 'bingo' && selection.length) {
      const isClassical = s => !!_createData.playlists?.[s.id]?.classical;
      const face = _bingoFaceChoice();
      if (face === Bingo.CLASSICAL_FACE && !selection.every(isClassical)) {
        msg = selection.some(isClassical)
          ? '⚠ La face D est faite pour la musique classique : certaines listes cochées ne sont pas 🎻.'
          : '⚠ La face D est faite pour la musique classique : coche une liste 🎻.';
      } else if (face !== Bingo.CLASSICAL_FACE && selection.some(isClassical)) {
        msg = 'ℹ Une liste cochée est de la musique classique 🎻 : la face D est plus adaptée.';
      }
    }
    el.textContent = msg;
    el.style.display = msg ? '' : 'none';
  }

  // Création : explication du mode de joker choisi ; « 1 chanson sur N » masqué si désactivé
  function onBingoJokerModeChange() {
    const mode = $('opt-bingo-joker-mode')?.value || 'solo';
    $('opt-bingo-joker-every').style.display = mode === 'off' ? 'none' : '';
    $('opt-bingo-joker-hint').textContent = Bingo.JOKER_MODE_HINTS[mode] || '';
  }

  async function _createBingoGame() {
    const clamp = (v, lo, hi, def) => Math.max(lo, Math.min(hi, parseInt(v) || def));
    const face = _bingoFaceChoice();
    const answerSec = clamp($('opt-bingo-sec').value, 5, 120, 25);
    const jokerEvery = clamp($('opt-bingo-joker').value, 3, 50, 10);
    const jokerMode = Bingo.JOKER_MODES.includes($('opt-bingo-joker-mode').value) ? $('opt-bingo-joker-mode').value : 'solo';
    const musicStop = $('opt-bingo-music').value === 'stop';   // musique coupée à la révélation
    localStorage.setItem(BINGO_PREFS_KEY, JSON.stringify({ face, faceVer: 2, answerSec, jokerEvery, jokerMode, musicStop }));

    if (!(await initFirebase()) || !getUid()) {
      toast('Connexion au serveur impossible, réessaie plus tard', 'error');
      return;
    }
    const songs = await _buildDeckFromForm();
    if (!songs) return;
    // Type d'artiste (solo ou groupe) de chaque carte, pour la catégorie « Solo ou groupe »
    songs.forEach(s => { s.type = Game.artistInfo(_createData.songs[s.id] || {}, _createData.artists).type; });
    const code = await _findFreeCode();
    if (!code) { toast('Impossible de réserver un code de partie, réessaie', 'error'); return; }
    state.gameCode = code;
    state.localMode = false;

    go('lobby');
    _showLobbyCode(code);
    $('loading-songs').style.display = 'none';
    $('start-btn').style.display = 'none';
    $('lobby-waiting').style.display = 'none';
    $('lobby-players').innerHTML = '';

    const deckSel = _getCreateSelection();   // gardé pour ajouter des chansons en fin de paquet
    const gs = Bingo.createState({ hostUid: getUid(), hostDevice: state.myId, songs, face, answerSec, jokerEvery, jokerMode, musicStop, deckSel });
    const { ref, set } = window._fbImports;
    const gameRef = ref(getDb(), 'games/' + code);
    try {
      await set(gameRef, gs);
    } catch (e) {
      console.error('Création du bingo refusée :', e);
      toast('Création de la partie refusée, réessaie', 'error');
      go('create');
      return;
    }
    state.gameRef = gameRef;
    state.gameState = gs;
    subscribeToGame(code);
    _renderBingoLobby(gs, []);
  }

  // L'écran de gestion = l'onglet qui a créé la partie (même compte Google possible sur plusieurs appareils)
  function _isBingoHost(gs) {
    return !!gs && gs.hostUid === getUid() && (!gs.hostDevice || gs.hostDevice === state.myId);
  }

  function _renderBingoLobby(gs, players) {
    const host = _isBingoHost(gs);
    $('lobby-players').innerHTML = `
      <div class="bingo-lobby-info">🎱 Bingo musical · ${esc(Bingo.FACE_NAMES[gs.face] || '')}</div>
      ${_bingoDeckSizeHtml(gs)}
      ${gs.face === Bingo.CLASSICAL_FACE ? _bingoPeriodsHtml() : ''}` +
      (players.length
        ? players.map(p => `
          <div class="player-row">
            <div class="pr-dot" style="background:${p.color}"></div>
            <div class="pr-name">${esc(p.name)}</div>
          </div>`).join('')
        : `<p class="lib-hint">Aucun joueur pour l'instant.</p>`);
    $('start-btn').style.display = host && players.length >= 1 ? 'block' : 'none';
    $('lobby-waiting').style.display = 'block';
    $('lobby-waiting').textContent = host
      ? 'Chaque joueur, toi compris, rejoint avec son téléphone : bouton « Rejoindre » et le code ci-dessus, ou le lien partagé.'
      : 'En attente du lancement par l\'écran de jeu…';
  }

  // Taille du paquet : une partie de bingo dure souvent 15 à 30 chansons
  const BINGO_SMALL_DECK = 20;
  function _bingoDeckSizeHtml(gs) {
    const n = gs.songs?.length || 0;
    return n < BINGO_SMALL_DECK
      ? `<p class="bingo-deck-size small">⚠ Seulement ${n} chanson${n > 1 ? 's' : ''} dans le paquet : la partie risque de s'arrêter avant une ligne.
          Vérifie la plage d'années et les % des listes (on pourra aussi en ajouter en cours de partie).</p>`
      : `<p class="bingo-deck-size">🃏 ${n} chansons dans le paquet</p>`;
  }

  // Face classique (D) : les périodes et leurs années (salle d'attente)
  function _bingoPeriodsHtml() {
    return `<div class="bingo-periods">
        <div class="bingo-periods-title">🎻 Les périodes (année de composition)</div>
        ${Bingo.PERIODS.map(p => `<div class="bingo-period"><b>${esc(p.name)}</b><span>${esc(Bingo.periodRange(p.name))}</span></div>`).join('')}
      </div>`;
  }

  // Lancement : une grille différente pour chaque joueur
  async function _startBingoGame() {
    const gs = state.gameState;
    if (!_isBingoHost(gs)) return;
    const ids = Object.keys(gs.players || {});
    if (!ids.length) { toast('Il faut au moins un joueur', 'error'); return; }
    const changes = { status: 'playing' };
    ids.forEach(id => {
      changes[`players/${id}/grid`] = Bingo.makeGrid(gs.face);
      changes[`players/${id}/marks`] = null;
    });
    try {
      const { ref, update } = window._fbImports;
      await update(ref(getDb(), 'games/' + state.gameCode), changes);
    } catch (e) {
      console.error('Lancement refusé :', e);
      toast('Impossible de lancer la partie', 'error');
    }
  }

  function _onBingoState(gs, currentScreen) {
    if (gs.status === 'lobby') {
      if (currentScreen === 'screen-lobby') renderLobby(gs);
      return;
    }
    if (currentScreen !== 'screen-bingo') go('bingo');
    if (_isBingoHost(gs)) _bingoHostPresence(gs);
    _renderBingo(gs);
  }

  // Présence de l'écran de gestion : games/<code>/hostOnline = true tant qu'il est connecté.
  // Firebase écrit false lui-même (onDisconnect) si l'onglet se ferme ou perd le réseau.
  // Au retour, l'hôte voit false et se réinscrit. Les vieilles parties (sans ce champ) n'affichent rien.
  let _presencePending = false;
  function _bingoHostPresence(gs) {
    if (gs.hostOnline === true || _presencePending || !window._fbImports?.onDisconnect) return;
    _presencePending = true;
    const { ref, set, onDisconnect } = window._fbImports;
    const r = ref(getDb(), `games/${state.gameCode}/hostOnline`);
    onDisconnect(r).set(false)
      .then(() => set(r, true))
      .catch(e => console.warn('Présence de l\'hôte :', e))
      .finally(() => { _presencePending = false; });
  }

  // ── Bingo : une manche (une chanson) ──
  // games/<code>/round : { n, songIndex, cat, joker, phase: 'spinning' | 'answering' | 'revealed',
  //   timerEnd (heure du serveur ; 0 = chrono pas encore lancé), jokerTurn, jokerWinner,
  //   bonus: { idJoueur: true } (croix déjà retirée à un adversaire pendant cette manche) }
  // games/<code>/answers/<idJoueur> : { value, finishedAt (heure du serveur) } — vidé à chaque roulette
  // players/<id>/marks/<case> = numéro de la manche où la case a été cochée
  // L'écran de gestion décide : lancer le chrono au premier « J'ai fini », révéler à la fin.

  const SPIN_MS = 3000;          // durée de la roulette
  const REVEAL_GRACE_MS = 1200;  // laisse arriver les réponses envoyées à la dernière seconde
  const SONG_START_SEC = 30;     // début de l'extrait dans la vidéo

  // Heure du serveur (le chrono doit être le même sur tous les appareils)
  let _serverOffset = 0;
  let _serverOffsetWatched = false;
  function _watchServerOffset() {
    if (_serverOffsetWatched || !window._fbImports || !getDb()) return;
    _serverOffsetWatched = true;
    const { ref, onValue } = window._fbImports;
    onValue(ref(getDb(), '.info/serverTimeOffset'), snap => { _serverOffset = snap.val() || 0; });
  }
  function _serverNow() { return Date.now() + _serverOffset; }

  async function _bingoUpdate(changes) {
    try {
      const { ref, update } = window._fbImports;
      await update(ref(getDb(), 'games/' + state.gameCode), changes);
      return true;
    } catch (e) {
      console.error('Bingo : écriture refusée', e);
      toast('Écriture refusée par le serveur', 'error');
      return false;
    }
  }

  // Tout ce qu'il faut pour dessiner une manche
  function _bingoCtx(gs) {
    const cats = Bingo.categories(gs.face, gs.pivot);
    const round = gs.round || null;
    const cat = round ? cats[round.cat] : null;
    const song = round ? gs.songs?.[round.songIndex] : null;
    const answers = gs.answers || {};
    const finishedAt = {};
    Object.entries(answers).forEach(([id, a]) => { if (a?.finishedAt) finishedAt[id] = a.finishedAt; });
    const order = Bingo.finishOrder(finishedAt);          // ordre des « J'ai fini »
    const players = Object.values(gs.players || {}).sort((a, b) => a.joinedAt - b.joinedAt);
    return { cats, round, cat, song, answers, order, players, pivot: gs.pivot };
  }

  function _answerLabel(cat, value) {
    if (value === undefined || value === null || value === '') return '—';
    return cat?.answer === 'decade' ? Bingo.decadeLabel(Number(value)) : String(value);
  }

  // Le jeu peut-il juger cette catégorie ? (années, décennie, choix : oui ; titre et artiste : non)
  function _bingoVerifiable(cat) { return !!cat && cat.answer !== 'text'; }

  // Verdict d'un joueur : true / false, ou null quand ce sont les joueurs qui jugent. Pas de réponse = false.
  function _bingoCheckOf(ctx, id) {
    const a = ctx.answers[id];
    if (!a || a.value === undefined || a.value === null || String(a.value).trim() === '') return false;
    return Bingo.checkAnswer(ctx.cat, ctx.song, ctx.pivot, a.value);
  }

  // Gagnant du joker. Catégorie vérifiable : le premier, dans l'ordre des « J'ai fini », qui a bon
  // (calculé, donc recalculé si l'année est corrigée). Titre / artiste : celui qui a dit « J'ai bon ».
  function _jokerWinner(ctx) {
    if (!ctx.round?.joker) return null;
    if (_bingoVerifiable(ctx.cat)) return ctx.order.find(id => _bingoCheckOf(ctx, id) === true) || null;
    return ctx.round.jokerWinner || null;
  }

  // Joueur qui doit dire s'il a bon (titre / artiste seulement ; le suivant dans l'ordre si le précédent a raté)
  function _jokerCandidate(ctx) {
    if (_bingoVerifiable(ctx.cat) || _jokerWinner(ctx)) return null;
    return ctx.order[ctx.round?.jokerTurn || 0] || null;
  }

  // A-t-il coché sa case pour cette chanson ? (révélation, écran de gestion)
  // 'done' : coché · 'todo' : bonne réponse (ou joker gagné) mais pas encore coché ·
  // 'maybe' : titre / artiste, le jeu ne sait pas s'il a bon · 'full' : plus de case libre · '' : rien à cocher
  function _bingoMarkState(ctx, p) {
    const { round } = ctx;
    if (!round || round.phase !== 'revealed') return '';
    const marks = p.marks || {};
    if (Object.values(marks).some(v => v === round.n)) return 'done';
    let should;
    const jw = round.joker ? _jokerWinner(ctx) : null;
    if (jw === p.id) should = true;
    else if (round.joker && !round.jokerAll) should = !jw && _jokerCandidate(ctx) === p.id ? null : false;
    else should = _bingoCheckOf(ctx, p.id);     // chanson normale, ou joker « gagnant + autres »
    if (should === false) return '';
    const anyCell = round.joker && jw === p.id;
    const free = Array.isArray(p.grid) && p.grid.some((_, i) => Bingo.canMark(p.grid, marks, i, round.cat, anyCell));
    if (!free) return 'full';
    return should ? 'todo' : 'maybe';
  }

  // Joueurs actifs qui ont bon mais n'ont pas encore coché
  function _bingoMarkTodo(gs, ctx) {
    const active = new Set(Bingo.activeIds(gs.players, gs.finalists));
    return ctx.players.filter(p => active.has(p.id) && _bingoMarkState(ctx, p) === 'todo').map(p => p.id);
  }

  // Grille : cases colorées par catégorie ; « ✕ » sur les cases cochées.
  // opts : { labels, tap (nom de la fonction App), canTap(i), roundN }
  function _bingoGridHtml(grid, marks, cats, opts = {}) {
    const size = Bingo.gridSize(grid);
    if (!Array.isArray(grid) || grid.length !== size * size) return '<p class="lib-hint">Grille absente.</p>';
    const winning = new Set(Bingo.completedLines(marks, size).flat());
    return grid.map((c, i) => {
      const cat = cats[c];
      const marked = Bingo.isMarked(marks, i);
      const cls = ['bg-cell'];
      if (marked) cls.push('marked');
      if (winning.has(i)) cls.push('win');
      if (opts.roundN && marks?.[i] === opts.roundN) cls.push('this-round');
      if (opts.canTap?.(i)) cls.push('can');
      const tap = opts.tap ? ` onclick="App.${opts.tap}(${i})"` : '';
      return `<div class="${cls.join(' ')}" style="--cat:${cat?.color || '#555'}"${tap}>
          ${opts.labels ? `<span class="bg-label">${esc(cat?.short || '')}</span>` : ''}
          ${marked ? '<span class="bg-x">✕</span>' : ''}
        </div>`;
    }).join('');
  }

  function _bingoLegendHtml(cats, current = -1) {
    return cats.map(c => `<div class="bl-item${c.index === current ? ' current' : ''}">
        <span class="bl-dot" style="background:${c.color}"></span>${esc(c.label)}</div>`).join('');
  }

  // Nombre de colonnes d'une grille (4 pour la face D, 5 sinon), pour le CSS
  function _gridSizeStyle(grid) { return `--size:${Bingo.gridSize(grid)}`; }

  // Bandeau de la catégorie en cours
  function _bingoCatHtml(cat, joker, big) {
    if (!cat) return '';
    return `<div class="b-cat${big ? ' big' : ''}" style="--cat:${cat.color}">
        ${joker ? '<div class="b-joker">🃏 JOKER</div>' : ''}
        <div class="b-cat-label">${esc(cat.label)}</div>
      </div>`;
  }

  // Bonne réponse et chanson (révélation)
  function _bingoTruthHtml(ctx, gs) {
    const { cat, song } = ctx;
    if (!song || !cat) return '';
    const typeTxt = song.type === 'groupe' ? 'Groupe' : song.type === 'solo' ? 'Solo' : '';
    return `<div class="b-truth" style="--cat:${cat.color}">
        <div class="b-truth-k">Réponse</div>
        <div class="b-truth-v">${esc(Bingo.answerText(cat, song, gs.pivot))}${cat.id === 'period' && song.year ? ` <span class="b-truth-y">(${song.year})</span>` : ''}</div>
        <div class="b-song">
          ${song.thumb ? `<img class="b-thumb" src="${esc(song.thumb)}" alt="" />` : ''}
          <div>
            <div class="b-song-title">${esc(song.title)}</div>
            <div class="b-song-artist">${esc(song.artist)}${typeTxt ? ' · ' + typeTxt : ''}</div>
            <div class="b-song-year">${song.year || ''}</div>
          </div>
        </div>
      </div>`;
  }

  function _renderBingo(gs) {
    _watchServerOffset();
    const ctx = _bingoCtx(gs);
    const host = _isBingoHost(gs);
    const finished = gs.status === 'finished';
    $('bingo-end').style.display = finished ? '' : 'none';
    $('bingo-host').style.display = host && !finished ? '' : 'none';
    $('bingo-player').style.display = !host && !finished ? '' : 'none';
    $('bingo-title').textContent = `Bingo musical · ${state.gameCode || ''}`;
    if (finished) {
      if (host) _stopBingoVideo();
      _renderBingoEnd(gs, ctx, host);
      return;
    }
    if (host) _renderBingoHost(gs, ctx); else _renderBingoPlayer(gs, ctx);
    _bingoStartTick();
  }

  // ── Fin de partie : « HITSTER ! » sur tous les écrans ──
  // gs.winners : [idJoueur] ; gs.endReason : 'line' (ligne complète) ou 'deck' (fin du paquet)
  function _renderBingoEnd(gs, ctx, host) {
    const winners = (Array.isArray(gs.winners) ? gs.winners : Object.values(gs.winners || {}))
      .filter(id => gs.players?.[id]);
    const name = id => `<span style="color:${gs.players[id].color}">${esc(gs.players[id].name)}</span>`;
    const iWon = winners.includes(state.myId);
    const title = winners.length > 1
      ? `🏆 Gagnants : ${winners.map(name).join(' et ')}`
      : winners.length ? `🏆 ${name(winners[0])} gagne !` : 'Partie terminée';
    const reason = gs.endReason === 'deck'
      ? 'Plus de chansons dans le paquet : victoire au plus grand nombre de lignes, puis de cases cochées.'
      : 'Ligne complète !';
    const rows = Bingo.ranking(gs.players, winners).map((p, i) => {
      const lines = Bingo.playerLines(p), cells = Bingo.playerMarks(p);
      return `<div class="be-row${winners.includes(p.id) ? ' win' : ''}">
          <span class="bh-rank">${i + 1}</span><span class="pr-dot" style="background:${p.color}"></span>
          <span class="bh-ans-name">${esc(p.name)}</span>
          <span class="be-score">${lines} ligne${lines > 1 ? 's' : ''} · ${cells} case${cells > 1 ? 's' : ''}</span>
        </div>`;
    }).join('');
    // Grilles des gagnants, ligne gagnante en évidence
    const boards = winners.map(id => {
      const p = gs.players[id];
      return `<div class="bingo-board has-bingo"><div class="bb-name"><span class="pr-dot" style="background:${p.color}"></span>${esc(p.name)}</div>
        <div class="bingo-grid mini" style="${_gridSizeStyle(p.grid)}">${_bingoGridHtml(p.grid, p.marks, ctx.cats, {})}</div></div>`;
    }).join('');
    const actions = host
      ? `<p class="be-reason">Rejouer avec les mêmes joueurs et de nouvelles grilles :</p>
         <div class="be-replay">${Bingo.FACE_IDS.map(f => `
           <button class="${gs.face === f ? 'btn-primary' : 'btn-secondary'}" onclick="App.bingoReplay('${f}')">
             🔁 ${esc(Bingo.FACE_NAMES[f])}</button>`).join('')}</div>
         <button class="btn-secondary" onclick="App.go('home')">Accueil</button>`
      : `<p class="bp-wait">L'écran de gestion peut lancer une nouvelle partie : reste ici.</p>
         <button class="btn-secondary" onclick="App.go('home')">Quitter</button>`;
    $('bingo-end').innerHTML = `
      <div class="be-hitster">HITSTER !</div>
      <div class="be-title">${title}</div>
      <p class="be-reason">${reason}${iWon ? ' Bravo ! 🎉' : ''}</p>
      <div class="be-boards">${boards}</div>
      <div class="be-rank">${rows}</div>
      <div class="be-actions">${actions}</div>`;
    // Confettis et vibration, une fois par partie
    const key = `${state.gameCode}-${gs.gameNo || 1}`;
    if (state.bingoEndShown !== key) {
      state.bingoEndShown = key;
      _confetti();
      if (iWon) try { navigator.vibrate?.([300, 100, 300, 100, 600]); } catch {}
    }
  }

  // ── Écran de gestion ──

  function _renderBingoHost(gs, ctx) {
    const { cats, round, cat } = ctx;
    const total = gs.songs?.length || 0;
    const left = Math.max(0, total - (gs.songIndex || 0));
    const jokerMode = Bingo.jokerModeOf(gs);
    $('bingo-host-info').innerHTML = `
      <div class="bh-face">${esc(Bingo.FACE_NAMES[gs.face] || '')}</div>
      <div class="bh-meta">Chanson ${round?.n || 0} · ${left} restantes</div>
      <div class="bh-settings">
        <span>⏱ Chrono <button class="bh-step" onclick="App.bingoSetting('answerSec', -5)">−</button>
          <b>${gs.answerSec} s</b><button class="bh-step" onclick="App.bingoSetting('answerSec', 5)">+</button></span>
        <span>🃏 <button class="bh-mode" onclick="App.bingoJokerMode()" title="${esc(Bingo.JOKER_MODE_HINTS[jokerMode])}">Joker :
          ${esc(Bingo.JOKER_MODE_NAMES[jokerMode])}</button>${jokerMode === 'off' ? '' : `
          1 sur <button class="bh-step" onclick="App.bingoSetting('jokerEvery', -1)">−</button>
          <b>${gs.jokerEvery}</b><button class="bh-step" onclick="App.bingoSetting('jokerEvery', 1)">+</button>`}</span>
        <span><button class="bh-mode" onclick="App.bingoMusicMode()">🎵 Musique : ${gs.musicStop ? 's\'arrête' : 'continue'}</button></span>
      </div>`;

    const wheel = $('bh-wheel');
    if (wheel.dataset.face !== gs.face) {           // redessinée si « Rejouer » change de face (4 ou 5 couleurs)
      const step = 360 / cats.length;
      wheel.style.background = `conic-gradient(${cats.map((c, i) => `${c.color} ${i * step}deg ${(i + 1) * step}deg`).join(', ')})`;
      wheel.dataset.face = gs.face;
    }
    const shown = round && round.phase !== 'spinning';
    $('bingo-legend-host').innerHTML = _bingoLegendHtml(cats, shown ? round.cat : -1);

    // Fin du paquet : ajouter des chansons (mêmes listes) ou terminer
    const deckEnd = `<p class="bh-big">Plus de chansons dans le paquet.</p>
      ${gs.deckSel ? `<button class="btn-primary" onclick="App.bingoAddSongs()" ${state.bingoAdding ? 'disabled' : ''}>
        ${state.bingoAdding ? 'Ajout en cours…' : `➕ Ajouter ${BINGO_ADD_SONGS} chansons`}</button>` : ''}
      <button class="btn-secondary" onclick="App.bingoEnd()">🏁 Terminer la partie</button>`;
    const name = id => `<b style="color:${gs.players[id].color}">${esc(gs.players[id].name)}</b>`;
    // Bonne réponse mais pas encore de croix : on prévient, et il faut appuyer deux fois pour tourner
    const todo = round?.phase === 'revealed' ? _bingoMarkTodo(gs, ctx) : [];
    const confirm = todo.length && state.bingoSpinConfirm === round.n;
    const todoNote = todo.length
      ? `<p class="bh-hint bh-todo">⌛ Pas encore coché : ${todo.map(name).join(', ')}</p>` : '';
    const spinBtn = left > 0
      ? todoNote + `<button class="btn-primary bingo-spin${confirm ? ' confirm' : ''}" onclick="App.spinBingo()">${confirm
          ? `⚠ ${todo.length} joueur${todo.length > 1 ? 's n\'ont' : ' n\'a'} pas coché : tourner quand même ?`
          : '🎡 Tourner la roulette'}</button>`
      : deckEnd;
    // Grilles ouvertes : tout le monde peut corriger sa grille (cocher / décocher n'importe quelle case)
    const openBtn = round?.phase === 'revealed'
      ? `<button class="btn-secondary bh-open" onclick="App.bingoToggleOpen()">${round.open
          ? '🔒 Fermer les grilles' : '🔓 Ouvrir les grilles (corriger)'}</button>` : '';
    const openNote = round?.open
      ? `<p class="bh-open-note">🔓 Grilles ouvertes : chaque joueur peut cocher ou décocher n'importe quelle case de sa grille.</p>` : '';
    const finalists = gs.finalists ? Bingo.activeIds(gs.players, gs.finalists) : null;
    const tieNote = finalists
      ? `<p class="bh-tie">⚔ Égalité : ${finalists.map(name).join(', ')} continuent seuls. Le premier qui complète une nouvelle ligne gagne.</p>` : '';
    let html = '';
    let actions = '';
    if (!round) {
      html = `<p class="bh-big">Prêts ? Les joueurs voient leur grille sur leur téléphone.</p>${tieNote}`;
      actions = spinBtn;
    } else if (round.phase === 'spinning') {
      html = `<p class="bh-big">🎡 La roulette tourne…</p>`;
      // Page rechargée pendant la roulette : permettre de continuer
      if (!state.bingoSpinning) actions = `<button class="btn-primary" onclick="App.bingoResume()">▶ Démarrer la chanson</button>`;
    } else if (round.phase === 'answering') {
      html = _bingoCatHtml(cat, round.joker, true) +
        (round.joker ? `<p class="bh-hint">Le plus rapide qui a bon gagne le joker : il coche n'importe quelle case !${round.jokerAll
          ? ' Les autres qui ont bon cochent dans la catégorie.' : ''}</p>` : '') +
        `<div class="bingo-timer big"></div>`;
      actions = `<button class="btn-secondary" onclick="App.bingoReplayMusic()">🔊 Relancer la musique</button>
        <button class="btn-secondary" onclick="App.bingoReveal()">Révéler maintenant</button>`;
    } else {
      // Sous la carte de la chanson : arrêter la musique, ou la réécouter
      const musicBtn = `<div class="bh-music">${state.bingoMusicOn
        ? `<button class="btn-secondary" onclick="App.bingoStopMusic()">⏹ Arrêter la musique</button>`
        : `<button class="btn-secondary" onclick="App.bingoReplayMusic()">🔊 Réécouter</button>`}</div>`;
      html = _bingoCatHtml(cat, round.joker, false) + _bingoTruthHtml(ctx, gs) + musicBtn + _bingoJokerStatusHtml(ctx, gs) + tieNote;
      // Quelqu'un a complété une ligne : on laisse tout le monde cocher, puis l'hôte annonce
      const pending = Bingo.pendingWinners(gs.players, gs.finalists);
      actions = pending.length
        ? `<p class="bh-line">🎉 Ligne complète : ${pending.map(name).join(', ')} !</p>
           <p class="bh-hint">Attends que tout le monde ait coché sa case, puis annonce.</p>${todoNote}
           <button class="btn-primary bingo-spin" onclick="App.bingoAnnounce()">🏆 HITSTER ! Annoncer</button>`
        : spinBtn;
      actions = openNote + actions + openBtn;
    }
    $('bh-round').innerHTML = html;
    // Correction d'année (admin) : seulement à la révélation ; redessinée quand elle change (la saisie reste)
    const fixKey = round?.phase === 'revealed' && _admin.isAdmin && ctx.song
      ? `${round.n}|${state.bingoFixOpen === round.n ? 1 : 0}|${ctx.song.year}` : '';
    if (state.bingoFixKey !== fixKey) {
      state.bingoFixKey = fixKey;
      $('bh-fix').innerHTML = fixKey ? _bingoFixHtml(ctx) : '';
      if (state.bingoFixOpen === round?.n) $('bh-fix-input')?.focus();
    }
    $('bh-actions').innerHTML = actions;
    $('bh-answers').innerHTML = _bingoHostAnswersHtml(gs, ctx);
    $('bingo-boards').innerHTML = ctx.players.map(p => `
      <div class="bingo-board${Bingo.playerLines(p) ? ' has-bingo' : ''}${finalists && !finalists.includes(p.id) ? ' out' : ''}">
        <div class="bb-name"><span class="pr-dot" style="background:${p.color}"></span>${esc(p.name)}
          <span class="bb-count">${Bingo.playerMarks(p)} / ${p.grid?.length || Bingo.CELLS}</span></div>
        <div class="bingo-grid mini" style="${_gridSizeStyle(p.grid)}">${_bingoGridHtml(p.grid, p.marks, cats, { roundN: round?.n })}</div>
      </div>`).join('');
    _bingoHostAuto(gs);
  }

  function _bingoJokerStatusHtml(ctx, gs) {
    const { round } = ctx;
    if (!round?.joker) return '';
    const name = id => esc(gs.players?.[id]?.name || '?');
    const jw = _jokerWinner(ctx);
    const others = round.jokerAll ? ' Les autres qui ont bon cochent dans la catégorie.' : '';
    if (jw) return `<p class="b-joker-status">🃏 Joker gagné par <b>${name(jw)}</b> : il coche la case de son choix.${others}</p>`;
    const cand = _jokerCandidate(ctx);
    if (cand) return `<p class="b-joker-status">🃏 <b>${name(cand)}</b> a fini en ${(round.jokerTurn || 0) + 1}<sup>${round.jokerTurn ? 'e' : 'er'}</sup> : a-t-il bon ?${others}</p>`;
    return `<p class="b-joker-status">🃏 Personne n'a gagné le joker.${others}</p>`;
  }

  const BINGO_MARK_LABELS = { done: '✕ cochée', todo: '⌛ doit cocher', maybe: '? coche s\'il a bon', full: 'aucune case libre' };

  // Liste des joueurs : qui a fini (et dans quel ordre), puis leurs réponses à la révélation
  function _bingoHostAnswersHtml(gs, ctx) {
    const { round, cat, song, answers, order, players } = ctx;
    if (!round || round.phase === 'spinning') return '';
    const revealed = round.phase === 'revealed';
    const rankOf = id => { const r = order.indexOf(id); return r < 0 ? 999 : r; };
    const active = new Set(Bingo.activeIds(gs.players, gs.finalists));   // égalité : seuls les finalistes répondent
    const rows = players.filter(p => active.has(p.id)).sort((a, b) => rankOf(a.id) - rankOf(b.id)).map(p => {
      const a = answers[p.id];
      const r = order.indexOf(p.id);
      let status, verdict = '';
      if (!revealed) {
        status = a?.finishedAt ? '✓ fini' : '<span class="dim">✍ écrit…</span>';
      } else {
        const empty = a?.value === undefined || a?.value === null || String(a.value).trim() === '';
        if (empty) {
          // Pas de réponse : comme une mauvaise réponse, affichée « Trop lent »
          verdict = ' ko';
          status = '<span class="missing">⏳ Trop lent</span>';
        } else {
          const check = Bingo.checkAnswer(cat, song, gs.pivot, a.value);
          verdict = check === true ? ' ok' : check === false ? ' ko' : '';
          status = `<b>${esc(_answerLabel(cat, a.value))}</b>${check === true ? ' <span class="ok">✓</span>' : check === false ? ' <span class="ko">✗</span>' : ''}`;
        }
      }
      const ms = revealed ? _bingoMarkState(ctx, p) : '';
      const mark = BINGO_MARK_LABELS[ms] ? `<span class="bh-mark ${ms}">${BINGO_MARK_LABELS[ms]}</span>` : '';
      return `<div class="bh-ans-row${verdict}${revealed && _jokerWinner(ctx) === p.id ? ' winner' : ''}">
          <span class="bh-rank">${r >= 0 ? r + 1 : '–'}</span>
          <span class="pr-dot" style="background:${p.color}"></span>
          <span class="bh-ans-name">${esc(p.name)}</span>
          <span class="bh-ans-v">${status}${mark}</span>
        </div>`;
    }).join('');
    return `<div class="bh-ans-title">${revealed ? 'Réponses (dans l\'ordre des « J\'ai fini »)' : 'Joueurs'}</div>${rows}`;
  }

  // Décisions de l'écran de gestion : lancer le chrono, révéler
  function _bingoHostAuto(gs) {
    const round = gs.round;
    if (!_isBingoHost(gs) || !round || round.phase !== 'answering') return;
    const ctx = _bingoCtx(gs);
    if (!round.timerEnd && ctx.order.length && state.bingoTimerSet !== round.n) {
      state.bingoTimerSet = round.n;
      const first = ctx.answers[ctx.order[0]].finishedAt;
      _bingoUpdate({ 'round/timerEnd': first + (gs.answerSec || 25) * 1000 });
    }
    const active = Bingo.activeIds(gs.players, gs.finalists);
    const allDone = active.length > 0 && active.every(id => ctx.answers[id]?.finishedAt);
    const timeUp = round.timerEnd && _serverNow() >= round.timerEnd + REVEAL_GRACE_MS;
    if ((allDone || timeUp) && state.bingoRevealed !== round.n) {
      state.bingoRevealed = round.n;
      bingoReveal();
    }
  }

  async function spinBingo() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || state.bingoSpinning) return;
    if (gs.round && gs.round.phase !== 'revealed') return;
    // Des joueurs ont bon mais n'ont pas coché : le premier appui demande confirmation
    if (gs.round && _bingoMarkTodo(gs, _bingoCtx(gs)).length && state.bingoSpinConfirm !== gs.round.n) {
      state.bingoSpinConfirm = gs.round.n;
      _renderBingo(gs);
      return;
    }
    // Prochaine chanson pour laquelle la roulette trouve une catégorie (tirage dans le sac de billes)
    const bag0 = Array.isArray(gs.bag) ? gs.bag : Object.values(gs.bag || {});
    let idx = gs.songIndex || 0;
    let draw = { cat: -1 };
    while (idx < (gs.songs?.length || 0)) {
      draw = Bingo.spinFromBag(gs.face, gs.songs[idx], bag0, gs.bagDrawn || 0);
      if (draw.cat >= 0) break;
      idx++;
    }
    const cat = draw.cat;
    if (cat < 0) { toast('Plus de chansons dans le paquet', 'error'); return; }
    const since = gs.jokerSince ?? 1;
    // Mode du joker fixé pour la manche (un changement en cours s'applique au prochain tour)
    const jokerMode = Bingo.jokerModeOf(gs);
    const joker = jokerMode !== 'off' && Bingo.nextIsJoker(since, gs.jokerEvery);
    const n = (gs.round?.n || gs.lastRound || 0) + 1;
    state.bingoSpinning = true;
    const ok = await _bingoUpdate({
      round: { n, songIndex: idx, cat, joker, jokerAll: joker && jokerMode === 'all',
        phase: 'spinning', timerEnd: 0, jokerTurn: 0, jokerWinner: '' },
      answers: null,
      songIndex: idx + 1,
      jokerSince: joker ? 0 : jokerMode === 'off' ? since : since + 1,   // désactivé : le compteur s'arrête
      bag: draw.bag,
      bagDrawn: draw.drawn,
    });
    if (!ok) { state.bingoSpinning = false; return; }
    _recordHistory(gs.songs[idx].id);
    _stopBingoVideo();                       // la chanson précédente jouait encore depuis la révélation
    _spinWheel(cat);
    if (joker) setTimeout(_jokerSound, SPIN_MS - 400);
    setTimeout(async () => {
      state.bingoSpinning = false;
      await _bingoUpdate({ 'round/phase': 'answering' });
      _playBingoSong(gs.songs[idx]);
    }, SPIN_MS);
  }

  // Page rechargée pendant la roulette
  async function bingoResume() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.round?.phase !== 'spinning') return;
    await _bingoUpdate({ 'round/phase': 'answering' });
    _playBingoSong(gs.songs?.[gs.round.songIndex]);
  }

  function bingoReplayMusic() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || !gs.round) return;
    _playBingoSong(gs.songs?.[gs.round.songIndex]);
    _renderBingo(gs);
  }

  // Révélation : arrêter la musique (sinon elle continue jusqu'au prochain tour de roulette)
  function bingoStopMusic() {
    _stopBingoVideo();
    if (state.gameState) _renderBingo(state.gameState);
  }

  // ── Fin de partie (écran de gestion) ──

  // « HITSTER ! » : un seul joueur avec une nouvelle ligne → il gagne ; plusieurs → égalité,
  // ils continuent seuls (finalists garde leur nombre de lignes à ce moment-là).
  async function bingoAnnounce() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.status !== 'playing' || gs.round?.phase !== 'revealed') return;
    const pending = Bingo.pendingWinners(gs.players, gs.finalists);
    if (!pending.length) return;
    if (pending.length === 1) {
      await _bingoUpdate({ status: 'finished', winners: pending, endReason: 'line', finalists: null });
      return;
    }
    const finalists = {};
    pending.forEach(id => { finalists[id] = Bingo.playerLines(gs.players[id]); });
    if (await _bingoUpdate({ finalists })) toast('Égalité ! Les finalistes continuent seuls');
  }

  // Grilles ouvertes (révélation) : chaque joueur corrige lui-même sa grille, sans restriction.
  // Se referment avec le bouton, ou d'elles-mêmes au prochain tour de roulette (nouvelle manche).
  async function bingoToggleOpen() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.status !== 'playing' || gs.round?.phase !== 'revealed') return;
    await _bingoUpdate({ 'round/open': !gs.round.open });
  }

  // Réglages pendant la partie (écran de gestion) : chrono et fréquence des jokers.
  // Le chrono s'applique au prochain « J'ai fini » qui le lance ; le joker, au prochain tour de roulette.
  // Mode du joker (écran de gestion) : désactivé → seul le gagnant → gagnant + autres → …
  // S'applique au prochain tour de roulette (le mode est fixé dans la manche).
  async function bingoJokerMode() {
    const gs = state.gameState;
    if (!_isBingoHost(gs)) return;
    const modes = Bingo.JOKER_MODES;
    const next = modes[(modes.indexOf(Bingo.jokerModeOf(gs)) + 1) % modes.length];
    if (await _bingoUpdate({ jokerMode: next })) toast(`Joker : ${Bingo.JOKER_MODE_NAMES[next]} (dès le prochain tour)`);
  }

  // Musique à la révélation (écran de gestion) : continue ↔ s'arrête, dès la prochaine révélation
  async function bingoMusicMode() {
    const gs = state.gameState;
    if (!_isBingoHost(gs)) return;
    const stop = !gs.musicStop;
    if (await _bingoUpdate({ musicStop: stop })) {
      toast(stop ? 'La musique s\'arrêtera à la révélation' : 'La musique continuera après la révélation');
    }
  }

  const BINGO_SETTINGS = { answerSec: { min: 5, max: 120, def: 25 }, jokerEvery: { min: 3, max: 50, def: 10 } };
  async function bingoSetting(key, delta) {
    const gs = state.gameState;
    const lim = BINGO_SETTINGS[key];
    if (!_isBingoHost(gs) || !lim) return;
    const v = Math.max(lim.min, Math.min(lim.max, (gs[key] || lim.def) + delta));
    if (v !== gs[key]) await _bingoUpdate({ [key]: v });
  }

  // ── Correction de l'année en partie (admin, écran de gestion) ──
  // Corrige la carte de la partie (les ✓ / ✗ se recalculent) et la banque (correction manuelle).
  function _bingoFixHtml(ctx) {
    if (state.bingoFixOpen !== ctx.round.n) {
      return `<button class="btn-year-correct" onclick="App.bingoToggleFix()">Corriger l'année ✎</button>`;
    }
    return `<div class="year-correction-form" style="display:flex;">
        <input type="number" id="bh-fix-input" min="${Game.MIN_YEAR}" max="${new Date().getFullYear()}" value="${ctx.song.year || ''}"
          onkeydown="if (event.key === 'Enter') App.bingoFixYear()" />
        <button class="btn-year-confirm" onclick="App.bingoFixYear()">Confirmer</button>
        <button class="btn-year-correct" onclick="App.bingoToggleFix()">Annuler ✕</button>
      </div>`;
  }

  function bingoToggleFix() {
    const gs = state.gameState;
    const n = gs?.round?.n;
    state.bingoFixOpen = state.bingoFixOpen === n ? null : n;
    _renderBingo(gs);
  }

  async function bingoFixYear() {
    const gs = state.gameState;
    const round = gs?.round;
    const song = gs?.songs?.[round?.songIndex];
    if (!_isBingoHost(gs) || !_admin.isAdmin || round?.phase !== 'revealed' || !song) return;
    const year = parseInt($('bh-fix-input')?.value);
    const maxY = new Date().getFullYear();
    if (!year || year < Game.MIN_YEAR || year > maxY) { toast(`Année entre ${Game.MIN_YEAR} et ${maxY}`, 'error'); return; }
    state.bingoFixOpen = null;
    if (year === song.year) { _renderBingo(gs); return; }
    if (await _bingoUpdate({ [`songs/${round.songIndex}/year`]: year })) {
      _saveYearToBank(song.id, year);
      toast(`Année corrigée : ${year} (aussi dans la banque)`);
    }
  }

  // Fin du paquet sans ligne : le plus de lignes, puis de cases cochées (égalité = co-gagnants)
  async function bingoEnd() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.status !== 'playing') return;
    const winners = Bingo.deckLeaders(gs.players, gs.finalists);
    await _bingoUpdate({ status: 'finished', winners, endReason: 'deck', finalists: null });
  }

  // Rejouer : mêmes joueurs, nouvelles grilles ; le paquet continue là où il en était
  async function bingoReplay(face) {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.status !== 'finished') return;
    const changes = {
      status: 'playing', round: null, answers: null, finalists: null, winners: null, endReason: null,
      face: Bingo.FACE_IDS.includes(face) ? face : gs.face,
      bag: null, bagDrawn: 0,                        // sac de billes neuf
      gameNo: (gs.gameNo || 1) + 1,
      lastRound: gs.round?.n || gs.lastRound || 0,   // les numéros de manche continuent (cases cochées, brouillons)
    };
    Object.keys(gs.players || {}).forEach(id => {
      changes[`players/${id}/grid`] = Bingo.makeGrid(changes.face);
      changes[`players/${id}/marks`] = null;
    });
    await _bingoUpdate(changes);
  }

  // Fin du paquet : ajouter des chansons des mêmes listes (mêmes %, même plage d'années),
  // sans reprendre celles déjà dans le paquet.
  const BINGO_ADD_SONGS = 30;

  // Nouvelles cartes pour un paquet (bingo ou tirage de cartes) : mêmes listes, mêmes %, même plage
  // d'années (sel = _getCreateSelection() à la création), sans ce qui est déjà dans le paquet
  // (même vidéo ou même chanson). Chaque carte reçoit son type d'artiste (solo / groupe).
  async function _fetchMoreSongs(deck, sel) {
    const { ref, get } = window._fbImports;
    const [songsSnap, hist, reset, artistsSnap] = await Promise.all([
      get(ref(getDb(), 'songs')), get(ref(getDb(), 'history')),
      get(ref(getDb(), 'historyResetAt')), get(ref(getDb(), 'artists')),
    ]);
    const bank = songsSnap.val() || {};
    const artists = artistsSnap.val() || {};
    const usedIds = new Set(deck.map(s => s?.id));
    const usedKeys = new Set(deck.map(s => (bank[s?.id] ? Game.songKey(bank[s.id]) : '')));
    usedKeys.delete('');
    const songsById = {};
    for (const [id, e] of Object.entries(bank)) {
      if (!usedIds.has(id) && !usedKeys.has(Game.songKey(e))) songsById[id] = e;
    }
    const selection = Array.isArray(sel.selection) ? sel.selection : Object.values(sel.selection || {});
    const fresh = Game.buildDeck({
      songsById, selection, minYear: sel.minYear || Game.MIN_YEAR, maxYear: sel.maxYear || 2100,
      history: hist.val() || {}, historyResetAt: reset.val() || 0, max: BINGO_ADD_SONGS,
    }).songs;
    fresh.forEach(s => { s.type = Game.artistInfo(bank[s.id] || {}, artists).type; });
    return { fresh, bank };
  }

  async function bingoAddSongs() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || !gs.deckSel || state.bingoAdding) return;
    state.bingoAdding = true;
    _renderBingo(gs);
    try {
      const deck = Array.isArray(gs.songs) ? gs.songs : Object.values(gs.songs || {});
      const { fresh } = await _fetchMoreSongs(deck, gs.deckSel);
      if (!fresh.length) { toast('Toutes les chansons de ces listes sont déjà dans le paquet', 'error'); return; }
      const changes = {};
      fresh.forEach((s, k) => { changes[`songs/${deck.length + k}`] = s; });
      if (await _bingoUpdate(changes)) toast(`${fresh.length} chanson${fresh.length > 1 ? 's' : ''} ajoutée${fresh.length > 1 ? 's' : ''}`);
    } catch (e) {
      console.error('Ajout de chansons impossible :', e);
      toast('Ajout de chansons impossible', 'error');
    } finally {
      state.bingoAdding = false;
      if (state.gameState) _renderBingo(state.gameState);
    }
  }

  async function bingoReveal() {
    const gs = state.gameState;
    if (!_isBingoHost(gs) || gs.round?.phase !== 'answering') return;
    state.bingoRevealed = gs.round.n;
    // Option « Musique » : s'arrête ici, ou continue jusqu'au prochain tour de roulette (ou « ⏹ »)
    if (gs.musicStop) _stopBingoVideo();
    await _bingoUpdate({ 'round/phase': 'revealed' });
  }

  // Roulette : le pointeur (en haut) s'arrête au milieu du secteur de la catégorie, ± un peu
  function _spinWheel(catIndex) {
    const w = $('bh-wheel');
    if (!w) return;
    const step = 360 / Bingo.categories(state.gameState?.face).length;
    const current = state.wheelAngle || 0;
    const jitter = (Math.random() - 0.5) * step * 0.6;
    const target = current - (current % 360) + 360 * 5 + (360 - (catIndex * step + step / 2)) + jitter;
    state.wheelAngle = target;
    w.style.transition = `transform ${SPIN_MS}ms cubic-bezier(0.15, 0.85, 0.25, 1)`;
    w.style.transform = `rotate(${target}deg)`;
  }

  // Son du joker, fabriqué par le navigateur (pas de fichier audio)
  function _jokerSound() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'square';
        o.frequency.value = f;
        const t = ac.currentTime + i * 0.11;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
        o.connect(g).connect(ac.destination);
        o.start(t);
        o.stop(t + 0.11);
      });
      setTimeout(() => ac.close(), 1500);
    } catch {}
  }

  // Fanfare de victoire (jouée avec les confettis, sur tous les appareils, Bingo comme Ligne du temps).
  // Montée sol-do-mi-sol, puis accord de do majeur tenu. Synthétisée : aucun fichier à charger.
  function _victorySound() {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)();
      ac.resume?.();   // le téléphone a déjà été touché pendant la partie : le son est permis
      const note = (f, start, dur, type = 'triangle', vol = 0.22) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = type;
        o.frequency.value = f;
        const t = ac.currentTime + start;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
        g.gain.setValueAtTime(vol, t + dur * 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(ac.destination);
        o.start(t);
        o.stop(t + dur + 0.05);
      };
      [392, 523, 659, 784].forEach((f, i) => note(f, i * 0.14, 0.16, 'square', 0.14));   // ta-ta-ta-ta
      note(659, 0.62, 0.12, 'square', 0.14);
      [523, 659, 784, 1047].forEach(f => note(f, 0.78, 1.3));                            // taaaa (accord)
      setTimeout(() => ac.close(), 2600);
    } catch {}
  }

  // Musique : lecteur YouTube caché sur l'écran de gestion
  function _playBingoSong(song) {
    _stopBingoVideo();
    if (!song?.id) return;
    const wrap = $('bingo-yt');
    if (window.YT?.Player) {
      wrap.innerHTML = '<div id="bingo-yt-frame"></div>';
      state.bingoYt = new YT.Player('bingo-yt-frame', {
        videoId: song.id, width: '100%', height: '100%',
        playerVars: { autoplay: 1, start: SONG_START_SEC, rel: 0, playsinline: 1 },
        events: { onError: e => _onBingoVideoError(song.id, e.data) },
      });
    } else {
      wrap.innerHTML = `<iframe allow="autoplay; encrypted-media"
        src="https://www.youtube.com/embed/${encodeURIComponent(song.id)}?autoplay=1&start=${SONG_START_SEC}&rel=0"></iframe>`;
    }
    state.bingoMusicOn = true;
  }

  function _stopBingoVideo() {
    try { state.bingoYt?.destroy(); } catch {}
    state.bingoYt = null;
    state.bingoMusicOn = false;
    const w = $('bingo-yt');
    if (w) w.innerHTML = '';
  }

  // Vidéo refusée par le lecteur : chanson suivante, avec la même catégorie
  function _onBingoVideoError(videoId, code) {
    if (![100, 101, 150].includes(code)) return;
    const gs = state.gameState;
    const round = gs?.round;
    if (!round || round.phase !== 'answering' || gs.songs?.[round.songIndex]?.id !== videoId) return;
    const reason = code === 100 ? 'introuvable ou privée' : 'lecture interdite sur les autres sites';
    if (_admin.isAdmin) _markUnplayable(videoId, `refusée par le lecteur : ${reason}`);
    const cat = Bingo.categories(gs.face, gs.pivot)[round.cat];
    let idx = gs.songIndex || 0;
    while (idx < gs.songs.length && !Bingo.canAsk(cat, gs.songs[idx])) idx++;
    if (idx >= gs.songs.length) { toast('Vidéo non disponible, et plus de chansons', 'error'); return; }
    toast(`Vidéo non disponible (${reason}) : chanson suivante`, 'error');
    _bingoUpdate({ 'round/songIndex': idx, songIndex: idx + 1 }).then(ok => {
      if (ok) { _recordHistory(gs.songs[idx].id); _playBingoSong(gs.songs[idx]); }
    });
  }

  // ── Téléphone du joueur ──

  function _renderBingoPlayer(gs, ctx) {
    const { cats, round, cat, answers } = ctx;
    const me = gs.players?.[state.myId];
    if (!me) {
      $('bingo-me').innerHTML = '<p class="lib-hint">Tu n\'es pas inscrit à cette partie.</p>';
      ['bp-status', 'bp-answer', 'bp-reveal', 'bp-bonus', 'bingo-grid', 'bingo-legend-player'].forEach(id => { $(id).innerHTML = ''; });
      return;
    }
    const mine = answers[state.myId];
    $('bp-host-away').innerHTML = gs.hostOnline === false
      ? `<div class="bp-host-away">⚠ L'écran de gestion est déconnecté. La partie reprendra à son retour.</div>` : '';
    $('bingo-me').innerHTML = `<span class="pr-dot" style="background:${me.color}"></span>${esc(me.name)}
      <span class="bb-count">${Bingo.playerMarks(me)} / ${me.grid?.length || Bingo.CELLS}</span>`;

    // Nouvelle manche : on oublie le brouillon
    if (round && state.bingoDraftRound !== round.n) {
      state.bingoDraftRound = round.n;
      state.bingoDraft = '';
      state.bingoBonusOpen = false;
    }
    // Joker annoncé : le téléphone vibre (une fois)
    if (round?.joker && round.phase === 'answering' && state.bingoBuzzed !== round.n) {
      state.bingoBuzzed = round.n;
      try { navigator.vibrate?.([120, 60, 120, 60, 240]); } catch {}
    }

    // Bandeau
    let status = '';
    if (!round) status = '<p class="bp-wait">En attente de la roulette…</p>';
    else if (round.phase === 'spinning') status = '<p class="bp-wait">🎡 La roulette tourne…</p>';
    else {
      status = _bingoCatHtml(cat, round.joker, false);
      if (round.phase === 'answering') {
        status += `<div class="bingo-timer"></div>`;
        if (round.joker) status += `<p class="bp-hint">Le plus rapide qui a bon coche n'importe quelle case !${round.jokerAll
          ? ' Les autres qui ont bon cochent dans la catégorie.' : ''}</p>`;
      }
    }
    // Égalité : seuls les finalistes continuent, les autres regardent
    const active = _bingoIsActive(gs);
    if (gs.finalists) {
      const names = Bingo.activeIds(gs.players, gs.finalists).map(id => esc(gs.players[id].name)).join(', ');
      status = (active
        ? `<div class="bp-tie">⚔ Égalité ! Complète une nouvelle ligne pour gagner.</div>`
        : `<div class="bp-tie">⚔ Égalité entre ${names} : ils continuent seuls. Tu regardes 👀</div>`) + status;
    }
    if (round?.phase === 'revealed' && round.open && active) {
      status = `<div class="bp-open">🔓 Grilles ouvertes : corrige ta grille.<br><small>Touche une case pour ajouter ou retirer une croix.</small></div>` + status;
    }
    $('bp-status').innerHTML = status;

    // Zone de réponse : redessinée seulement quand l'étape change (la saisie en cours reste)
    const viewKey = round ? `${round.n}|${round.phase}|${mine?.finishedAt ? 1 : 0}|${active ? 1 : 0}` : 'none';
    if (state.bingoView !== viewKey) {
      state.bingoView = viewKey;
      $('bp-answer').innerHTML = active ? _bingoAnswerZoneHtml(gs, ctx, mine) : '';
      const input = $('bp-input');
      if (input && round?.phase === 'answering') input.focus();
    }

    // Révélation
    const pending = round?.phase === 'revealed' ? Bingo.pendingWinners(gs.players, gs.finalists) : [];
    $('bp-reveal').innerHTML = round?.phase === 'revealed'
      ? _bingoTruthHtml(ctx, gs) + (active ? _bingoMarkHelpHtml(gs, ctx, me, mine) : '') +
        (pending.length ? `<p class="bh-line">🎉 Ligne complète : ${pending.map(id => esc(gs.players[id].name)).join(', ')} !</p>` : '')
      : '';
    $('bp-bonus').innerHTML = _bingoBonusHtml(gs, ctx, me, mine);

    // Grille : petite pendant qu'on répond (plus de place pour écrire), grande pour cocher
    const answering = round && round.phase !== 'revealed';
    const grid = $('bingo-grid');
    grid.className = 'bingo-grid ' + (answering ? 'small' : 'big');
    grid.style.setProperty('--size', Bingo.gridSize(me.grid));
    const canTap = round?.phase === 'revealed' ? i => _bingoCanTap(gs, ctx, me, i) : null;
    grid.innerHTML = _bingoGridHtml(me.grid, me.marks, cats, {
      labels: !answering, roundN: round?.n, canTap,
      tap: round?.phase === 'revealed' ? 'bingoTapCell' : null,
    });
    $('bingo-legend-player').innerHTML = _bingoLegendHtml(cats, round && round.phase !== 'spinning' ? round.cat : -1);
  }

  function _bingoAnswerZoneHtml(gs, ctx, mine) {
    const { round, cat, song } = ctx;
    if (!round || round.phase === 'spinning' || !cat) return '';
    if (round.phase === 'revealed' || mine?.finishedAt) {
      let hint = '', verdict = '';
      if (round.phase === 'revealed' && !mine) {
        // Pas de réponse : même présentation qu'une mauvaise réponse
        return `<div class="bp-my empty ko">Pas de réponse</div><div class="bp-check ko">⏳ Trop lent</div>`;
      }
      if (round.phase === 'revealed' && mine) {
        const check = Bingo.checkAnswer(cat, song, gs.pivot, mine.value);
        verdict = check === true ? ' ok' : check === false ? ' ko' : '';
        hint = check === true ? '<div class="bp-check ok">✓ Bonne réponse</div>'
          : check === false ? '<div class="bp-check ko">✗ Pas cette fois</div>'
          : '<div class="bp-check">Montre ta réponse : les autres jugent !</div>';
      } else if (mine) {
        hint = '<div class="bp-check">Réponse verrouillée. En attente des autres…</div>';
      }
      return `<div class="bp-my${mine ? verdict : ' empty'}">${esc(mine ? _answerLabel(cat, mine.value) : 'Pas de réponse')}</div>${hint}`;
    }
    const draft = state.bingoDraft || '';
    let field = '';
    if (cat.answer === 'text') {
      const classical = gs.face === Bingo.CLASSICAL_FACE;
      const placeholder = cat.id === 'title'
        ? (classical ? "Titre de l'œuvre…" : 'Titre de la chanson…')
        : cat.id === 'either' ? 'Titre de la chanson ou artiste…'
        : (classical ? 'Nom du compositeur…' : "Nom de l'artiste ou du groupe…");
      field = `<textarea id="bp-input" class="bp-text" rows="2" maxlength="80" placeholder="${placeholder}"
        oninput="App.bingoSetDraft(this.value)">${esc(draft)}</textarea>`;
    } else if (cat.answer === 'year') {
      field = `<input id="bp-input" class="bp-year" type="number" inputmode="numeric" min="${Game.MIN_YEAR}" max="2100" placeholder="Année"
        value="${esc(draft)}" oninput="App.bingoSetDraft(this.value)" />`;
    } else {
      const choices = cat.answer === 'decade'
        ? Bingo.decadesOf(gs.songs).map(d => ({ v: String(d), label: Bingo.decadeLabel(d) }))
        : cat.choices.map(c => ({ v: c, label: c, sub: cat.id === 'period' ? Bingo.periodRange(c) : '' }));
      // Période : 4 boutons en 2 × 2, avec les années sous le nom
      const cls = cat.id === 'period' ? '' : choices.length > 2 ? ' many' : '';
      field = `<div class="bp-choices${cls}">${choices.map(c =>
        `<button class="bp-choice${draft === c.v ? ' sel' : ''}" data-v="${esc(c.v)}" onclick="App.bingoChoose('${esc(c.v)}')">${esc(c.label)}${
          c.sub ? `<span class="bp-choice-sub">${esc(c.sub)}</span>` : ''}</button>`).join('')}</div>`;
    }
    return `${field}<button class="btn-primary bp-done" onclick="App.bingoFinish()">J'ai fini ✋</button>`;
  }

  // Qu'est-ce que je peux cocher ? (révélation)
  // Le joueur joue-t-il encore ? (égalité : seuls les finalistes continuent)
  function _bingoIsActive(gs) {
    return Bingo.activeIds(gs.players, gs.finalists).includes(state.myId);
  }

  function _bingoCanTap(gs, ctx, me, i) {
    const { round } = ctx;
    if (!_bingoIsActive(gs)) return false;
    if (round.open) return true;                                          // grilles ouvertes : tout est permis
    const marks = me.marks || {};
    if (Object.values(marks).some(v => v === round.n)) return false;   // déjà une case pour cette chanson
    if (round.joker && _jokerWinner(ctx) === state.myId) return Bingo.canMark(me.grid, marks, i, round.cat, true);
    if (round.joker && !round.jokerAll) return false;                     // seul le gagnant du joker coche
    // Il faut une réponse, et qu'elle ne soit pas fausse quand le jeu peut juger (null = les joueurs jugent)
    return !!ctx.answers[state.myId] && _bingoCheckOf(ctx, state.myId) !== false && Bingo.canMark(me.grid, marks, i, round.cat, false);
  }

  function _bingoMarkHelpHtml(gs, ctx, me, mine) {
    const { round, cat } = ctx;
    if (round.open) return '';                                             // bandeau « Grilles ouvertes » en haut
    const markedNow = Object.values(me.marks || {}).some(v => v === round.n);
    if (markedNow) return `<p class="bp-hint">Case cochée ✓ (touche-la pour l'annuler)</p>`;
    let jokerLine = '';
    if (round.joker) {
      const name = id => esc(gs.players?.[id]?.name || '?');
      const jw = _jokerWinner(ctx);
      if (jw === state.myId) return `<p class="bp-hint strong">🃏 Joker gagné ! Coche <b>n'importe quelle case</b>.</p>`;
      const cand = _jokerCandidate(ctx);
      if (cand === state.myId) {
        return `<div class="bp-joker-ask"><p class="bp-hint strong">🃏 C'est à toi : as-tu la bonne réponse ?</p>
          <div class="bp-choices"><button class="bp-choice ok" onclick="App.bingoJoker(true)">✓ J'ai bon</button>
          <button class="bp-choice ko" onclick="App.bingoJoker(false)">✗ Raté</button></div></div>`;
      }
      jokerLine = jw ? `<p class="bp-hint">🃏 ${name(jw)} a gagné le joker.</p>`
        : cand ? `<p class="bp-hint">🃏 ${name(cand)} vérifie sa réponse…</p>`
        : `<p class="bp-hint">🃏 Personne n'a gagné le joker.</p>`;
      if (!round.jokerAll) return jokerLine;
      // « Gagnant + autres » : les autres qui ont bon cochent dans la catégorie, comme d'habitude
    }
    if (!mine) return jokerLine + `<p class="bp-hint">Pas de réponse pour cette chanson.</p>`;
    const check = _bingoCheckOf(ctx, state.myId);
    if (check === false) return jokerLine + `<p class="bp-hint">Pas de case à cocher pour cette chanson.</p>`;
    if (check === true) return jokerLine + `<p class="bp-hint strong">Coche une case <span class="b-sq" style="--cat:${cat.color}" title="${esc(cat.label)}"></span></p>`;
    return jokerLine + `<p class="bp-hint">Tu as bon ? Coche une case <span class="b-sq" style="--cat:${cat.color}" title="${esc(cat.label)}"></span></p>`;
  }

  // Année exacte (± 2 / ± 4) : retirer une croix à un adversaire, une fois par chanson.
  // Règle officielle (face A), désactivée pour l'instant à la demande de l'utilisateur :
  // mettre true pour la réactiver (bouton 🎯 sur le téléphone à la révélation).
  const BINGO_EXACT_BONUS = false;

  function _bingoBonusAllowed(gs, ctx, mine) {
    if (!BINGO_EXACT_BONUS) return false;
    const { round, cat, song } = ctx;
    return round?.phase === 'revealed' && !!mine && Bingo.isExactBonus(cat, song, mine.value) && !round.bonus?.[state.myId];
  }

  function _bingoBonusHtml(gs, ctx, me, mine) {
    if (!_bingoBonusAllowed(gs, ctx, mine)) return '';
    if (!state.bingoBonusOpen) {
      return `<button class="btn-secondary bp-bonus-btn" onclick="App.bingoBonus()">🎯 Année exacte ! Retirer une croix à un adversaire</button>`;
    }
    const others = ctx.players.filter(p => p.id !== state.myId);
    const boards = others.map(p => Bingo.playerMarks(p)
      ? `<div class="bingo-board">
          <div class="bb-name"><span class="pr-dot" style="background:${p.color}"></span>${esc(p.name)}</div>
          <div class="bingo-grid mini tappable" style="${_gridSizeStyle(p.grid)}">${p.grid.map((c, i) => Bingo.isMarked(p.marks, i)
            ? `<div class="bg-cell marked can" style="--cat:${ctx.cats[c].color}" onclick="App.bingoRemove('${p.id}', ${i})"><span class="bg-x">✕</span></div>`
            : `<div class="bg-cell" style="--cat:${ctx.cats[c].color}"></div>`).join('')}</div>
        </div>` : '').join('');
    return `<p class="bp-hint strong">🎯 Touche la croix à retirer :</p>
      <div class="bingo-boards">${boards || '<p class="lib-hint">Personne n\'a encore de croix.</p>'}</div>
      <button class="btn-secondary songs-small" onclick="App.bingoBonus()">Annuler</button>`;
  }

  // Chrono (écran de gestion et téléphones) et envoi automatique à la fin du temps
  function _bingoStartTick() {
    if (state.bingoTickId) return;
    state.bingoTickId = setInterval(() => {
      const gs = state.gameState;
      if (gs?.mode !== 'bingo' || gs.status !== 'playing') {
        clearInterval(state.bingoTickId);
        state.bingoTickId = null;
        return;
      }
      const round = gs.round;
      if (round?.phase !== 'answering') return;
      let text = 'Le chrono démarre au premier « J\'ai fini »';
      let urgent = false;
      if (round.timerEnd) {
        const secs = Math.max(0, Math.ceil((round.timerEnd - _serverNow()) / 1000));
        text = `⏱ ${secs}`;
        urgent = secs <= 5;
        // Temps écoulé : on envoie ce qui est écrit, même sans « J'ai fini »
        if (secs === 0 && !_isBingoHost(gs) && state.bingoAutoSent !== round.n && !gs.answers?.[state.myId]) {
          state.bingoAutoSent = round.n;
          if (String(state.bingoDraft || '').trim()) bingoFinish();
        }
      }
      document.querySelectorAll('.bingo-timer').forEach(el => {
        el.textContent = text;
        el.classList.toggle('urgent', urgent);
        el.classList.toggle('running', !!round.timerEnd);
      });
      if (_isBingoHost(gs)) _bingoHostAuto(gs);
    }, 250);
  }

  function bingoSetDraft(v) { state.bingoDraft = v; }

  function bingoChoose(v) {
    state.bingoDraft = v;
    document.querySelectorAll('#bp-answer .bp-choice').forEach(b => b.classList.toggle('sel', b.dataset.v === v));
  }

  async function bingoFinish() {
    const gs = state.gameState;
    const round = gs?.round;
    if (!round || round.phase !== 'answering' || gs.answers?.[state.myId]?.finishedAt || !_bingoIsActive(gs)) return;
    const cat = Bingo.categories(gs.face, gs.pivot)[round.cat];
    const v = String(state.bingoDraft ?? '').trim();
    if (!v) { toast('Écris ou choisis ta réponse d\'abord', 'error'); return; }
    if (cat.answer === 'year' && !(Number(v) >= Game.MIN_YEAR && Number(v) <= 2100)) { toast('Écris une année, par exemple 1984', 'error'); return; }
    const { serverTimestamp } = window._fbImports;
    await _bingoUpdate({ [`answers/${state.myId}`]: { value: v.slice(0, 80), finishedAt: serverTimestamp() } });
  }

  async function bingoTapCell(i) {
    const gs = state.gameState;
    const round = gs?.round;
    const me = gs?.players?.[state.myId];
    if (!round || round.phase !== 'revealed' || !me || !_bingoIsActive(gs)) return;
    const marks = me.marks || {};
    const size = Bingo.gridSize(me.grid);
    const path = `players/${state.myId}/marks/${i}`;
    if (round.open) {
      // Grilles ouvertes : on ajoute ou retire n'importe quelle croix. Une croix de correction vaut
      // -n (et non n) : elle ne compte pas comme « la case de cette chanson » une fois les grilles fermées.
      if (Bingo.isMarked(marks, i)) { await _bingoUpdate({ [path]: null }); return; }
      const ok = await _bingoUpdate({ [path]: -round.n });
      if (ok && Bingo.lineCount({ ...marks, [i]: -round.n }, size) > Bingo.lineCount(marks, size)) {
        toast('🎉 Ligne complète ! Crie « HITSTER ! »');
        try { navigator.vibrate?.([200, 80, 200, 80, 400]); } catch {}
      }
      return;
    }
    if (marks[i] === round.n) { await _bingoUpdate({ [path]: null }); return; }   // annuler
    if (Object.values(marks).some(v => v === round.n)) { toast('Une seule case par chanson (touche ta case pour l\'annuler)', 'error'); return; }
    const ctx = _bingoCtx(gs);
    const jokerWon = round.joker && _jokerWinner(ctx) === state.myId;
    if (round.joker && !jokerWon && !round.jokerAll) { toast('Pendant un joker, seul le gagnant coche une case', 'error'); return; }
    if (!jokerWon && !ctx.answers[state.myId]) { toast('Pas de réponse pour cette chanson', 'error'); return; }
    if (!jokerWon && _bingoCheckOf(ctx, state.myId) === false) { toast('Mauvaise réponse : pas de case cette fois', 'error'); return; }
    if (!_bingoCanTap(gs, ctx, me, i)) {
      toast(Bingo.isMarked(marks, i) ? 'Case déjà cochée' : `Choisis une case « ${ctx.cat.label} »`, 'error');
      return;
    }
    const ok = await _bingoUpdate({ [path]: round.n });
    if (ok && Bingo.lineCount({ ...marks, [i]: round.n }, size) > Bingo.lineCount(marks, size)) {
      toast('🎉 Ligne complète ! Crie « HITSTER ! »');
      try { navigator.vibrate?.([200, 80, 200, 80, 400]); } catch {}
    }
  }

  // Joker : le joueur dont c'est le tour dit s'il a bon (sinon, au suivant dans l'ordre)
  async function bingoJoker(correct) {
    const gs = state.gameState;
    const round = gs?.round;
    if (!round?.joker || round.phase !== 'revealed' || round.jokerWinner) return;
    const ctx = _bingoCtx(gs);
    if (_jokerCandidate(ctx) !== state.myId) return;   // null pour une catégorie que le jeu juge lui-même
    await _bingoUpdate(correct ? { 'round/jokerWinner': state.myId } : { 'round/jokerTurn': (round.jokerTurn || 0) + 1 });
  }

  function bingoBonus() {
    state.bingoBonusOpen = !state.bingoBonusOpen;
    _renderBingo(state.gameState);
  }

  async function bingoRemove(playerId, cell) {
    const gs = state.gameState;
    const ctx = _bingoCtx(gs);
    if (!_bingoBonusAllowed(gs, ctx, ctx.answers[state.myId]) || playerId === state.myId) return;
    if (!Bingo.isMarked(gs.players?.[playerId]?.marks, cell)) return;
    state.bingoBonusOpen = false;
    const ok = await _bingoUpdate({
      [`players/${playerId}/marks/${cell}`]: null,
      [`round/bonus/${state.myId}`]: true,
    });
    if (ok) toast(`Croix retirée à ${gs.players[playerId].name}`);
  }

  // ── Choix des listes (création de partie) ──────────────────
  // Les chansons viennent de la bibliothèque (Firebase) : plus de clé API
  // ni de lien YouTube à la création. Voir Game.buildDeck pour le tirage.

  const CREATE_PREFS_KEY = 'hitster_create_prefs';
  let _createData = { playlists: {}, songs: {}, history: {}, historyResetAt: 0, artists: {} };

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
      const [pl, songs, hist, reset, artists] = await Promise.all([
        get(ref(getDb(), 'playlists')), get(ref(getDb(), 'songs')),
        get(ref(getDb(), 'history')), get(ref(getDb(), 'historyResetAt')),
        get(ref(getDb(), 'artists')),
      ]);
      _createData = { playlists: pl.val() || {}, songs: songs.val() || {}, history: hist.val() || {},
        historyResetAt: reset.val() || 0, artists: artists.val() || {} };
    } catch (e) {
      console.error('Lecture de la bibliothèque impossible :', e);
      $('create-playlists').innerHTML = '<p class="lib-hint">Impossible de lire les listes. Réessaie plus tard.</p>';
      return;
    }
    _renderCreatePlaylists();
  }

  function _renderCreatePlaylists() {
    // Bingo face classique (D) : les listes 🎻 (musique classique) d'abord
    const classicalFirst = _gameKind() === 'bingo' && _bingoFaceChoice() === Bingo.CLASSICAL_FACE;
    const pl = _createData.playlists;
    const ids = Object.keys(pl).sort((a, b) =>
      (classicalFirst ? (!!pl[b].classical - !!pl[a].classical) : 0) || (pl[a].name || '').localeCompare(pl[b].name || ''));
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
      const n = Game.countAvailable(_createData.songs, [id], Game.MIN_YEAR, 2100);
      return `
        <div class="create-pl-row">
          <label class="create-pl-check">
            <input type="checkbox" class="create-pl-box" data-id="${id}" ${checked.has(id) ? 'checked' : ''}
              onchange="App.updateCreateCount()" />
            <span><b>${esc(p.name)}</b>${p.classical ? ' 🎻' : ''} <span class="create-pl-n">${n} chansons</span></span>
          </label>
          <input type="number" class="create-pl-pct" data-id="${id}" min="1" max="100" placeholder="%"
            value="${pcts[id] || ''}" oninput="App.updateCreateCount()" />
          <span class="create-pl-real" data-id="${id}"></span>
        </div>`;
    }).join('');
    updateCreateCount();
  }

  // Sélection du formulaire : { selection: [{id, pct}], minYear, maxYear }
  function _getCreateSelection() {
    const pctOf = id => parseInt(document.querySelector(`.create-pl-pct[data-id="${id}"]`)?.value) || null;
    const selection = Array.from(document.querySelectorAll('.create-pl-box:checked'))
      .map(box => ({ id: box.dataset.id, pct: pctOf(box.dataset.id) }));
    const minYear = parseInt($('opt-min-year').value) || Game.MIN_YEAR;
    const maxYear = parseInt($('opt-max-year').value) || _defaultMaxYear();
    return { selection, minYear, maxYear };
  }

  // Compteur « N chansons disponibles » (et mémorise les choix pour la prochaine fois)
  function updateCreateCount() {
    const { selection, minYear, maxYear } = _getCreateSelection();
    const pcts = {};
    selection.forEach(s => { if (s.pct) pcts[s.id] = s.pct; });
    localStorage.setItem(CREATE_PREFS_KEY, JSON.stringify({ ids: selection.map(s => s.id), pcts }));
    _updateBingoFaceWarning(selection);
    _updatePctTotal(selection);
    const el = $('create-count');
    if (!el) return;
    if (!selection.length) { el.textContent = 'Coche au moins une liste.'; return; }
    const n = Game.countAvailable(_createData.songs, selection.map(s => s.id), minYear, maxYear);
    el.textContent = `${n} chanson${n > 1 ? 's' : ''} disponible${n > 1 ? 's' : ''}` +
      (n > 80 ? ' (une partie en tire 80)' : '');
  }

  // Total des % des listes cochées, et ce que le tirage en fera (voir Game.buildDeck).
  // Aucun % saisi : rien n'est affiché (tirage au hasard parmi toutes les listes).
  function _updatePctTotal(selection) {
    const totalEl = $('create-pct-total'), msgEl = $('create-pct-msg');
    if (!totalEl || !msgEl) return;
    const withPct = selection.filter(s => s.pct > 0);
    const total = withPct.reduce((sum, s) => sum + s.pct, 0);
    const empty = selection.length - withPct.length;
    let cls = '', msg = '';
    if (withPct.length) {
      if (empty && total >= 100) {
        cls = 'warn';
        msg = `⚠ ${empty > 1 ? 'Les listes sans % ne seront pas utilisées' : 'La liste sans % ne sera pas utilisée'}`;
      } else if (empty) {
        cls = 'ok';
        msg = `+ ${Math.round(100 - total)} % pour ${empty > 1 ? 'les listes' : 'la liste'} sans %`;
      } else if (total === 100) {
        cls = 'ok';
      } else {
        cls = 'warn';
        msg = 'Pas 100 % : ajusté en proportion';
      }
    }
    // % réel de chaque liste cochée, à droite de sa case. Aucun % saisi : part prévue d'après le
    // nombre de chansons de chaque liste (« ≈ », plus pâle : c'est une estimation)
    const { minYear, maxYear } = _getCreateSelection();
    const typed = Game.pctShares(selection);
    const shares = typed || Game.poolShares(_createData.songs, selection, minYear, maxYear);
    const realOf = {};
    selection.forEach((s, i) => { if (shares) realOf[s.id] = Math.round(shares[i] * 100); });
    document.querySelectorAll('.create-pl-real').forEach(el => {
      const r = realOf[el.dataset.id];
      el.textContent = r === undefined ? '' : typed ? `→ ${r} %` : `≈ ${r} %`;
      el.classList.toggle('zero', r === 0);
      el.classList.toggle('estimate', !typed && r !== undefined);
    });
    totalEl.textContent = withPct.length ? `${total} %` : '';
    totalEl.className = 'create-pct-total ' + cls;
    msgEl.textContent = msg;
    msgEl.className = 'create-pct-msg ' + cls;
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

  // ── Tirage de cartes ───────────────────────────────────────
  // Pour jouer avec un jeu de bingo en carton : l'appli tire une chanson, la fait jouer, puis révèle
  // tout (titre, artiste, année, décennie, solo / groupe). Un seul appareil, rien dans Firebase
  // (sauf l'historique des chansons jouées) : recharger la page perd le paquet.
  // Chrono facultatif : désactivé, lancé au tirage, ou lancé par un bouton ; bips aux 3 dernières secondes.

  const DRAW_PREFS_KEY = 'hitster_draw_prefs';   // { timerMode: 'off'|'draw'|'button', timerSec }
  const DRAW_TIMER_MODES = ['off', 'draw', 'button'];
  const DRAW_BEEP_FROM = 3;                      // bips pendant les N dernières secondes

  function _drawPrefs() {
    let p = {};
    try { p = JSON.parse(localStorage.getItem(DRAW_PREFS_KEY) || '{}'); } catch {}
    return {
      timerMode: DRAW_TIMER_MODES.includes(p.timerMode) ? p.timerMode : 'draw',
      timerSec: Math.max(5, Math.min(120, parseInt(p.timerSec) || 25)),
    };
  }
  function _saveDrawPrefs(d) {
    localStorage.setItem(DRAW_PREFS_KEY, JSON.stringify({ timerMode: d.timerMode, timerSec: d.timerSec }));
  }

  // Marque les cartes qui viennent d'une liste 🎻 cochée (pour afficher la période à la révélation)
  function _markClassical(songs, bank, sel) {
    const ids = (Array.isArray(sel.selection) ? sel.selection : Object.values(sel.selection || {}))
      .map(s => s.id).filter(id => _createData.playlists?.[id]?.classical);
    songs.forEach(s => { s.classical = ids.some(id => bank[s.id]?.playlists?.[id]); });
  }

  async function _createDrawGame() {
    const songs = await _buildDeckFromForm();
    if (!songs) return;
    songs.forEach(s => { s.type = Game.artistInfo(_createData.songs[s.id] || {}, _createData.artists).type; });
    const deckSel = _getCreateSelection();
    _markClassical(songs, _createData.songs, deckSel);
    _stopDrawTimer();
    state.draw = {
      songs, deckSel,
      drawn: [],          // cartes tirées, dans l'ordre (la dernière = la carte en cours)
      revealed: false,
      adding: false,
      ..._drawPrefs(),
    };
    go('draw');
    _renderDraw();
  }

  function _drawCurrent() {
    const d = state.draw;
    return d?.drawn.length ? d.drawn[d.drawn.length - 1] : null;
  }

  // Tire la carte suivante : musique, et chrono si « au tirage »
  function drawNext() {
    const d = state.draw;
    if (!d) return;
    _drawAudio();   // prépare le son des bips pendant un appui (exigé par les navigateurs)
    _stopDrawTimer();
    const song = d.songs[d.drawn.length];
    if (!song) { _stopDrawVideo(); _renderDraw(); return; }
    d.drawn.push(song);
    d.revealed = false;
    _recordHistory(song.id);
    _playDrawSong(song);
    if (d.timerMode === 'draw') _startDrawTimerNow();
    _renderDraw();
  }

  function drawReveal() {
    const d = state.draw;
    if (!d || !_drawCurrent() || d.revealed) return;
    d.revealed = true;
    _stopDrawTimer();
    _renderDraw();
  }

  function drawStartTimer() {
    const d = state.draw;
    if (!d || !_drawCurrent() || d.revealed) return;
    _drawAudio();
    _startDrawTimerNow();
    _renderDraw();
  }

  function drawTimerMode(mode) {
    const d = state.draw;
    if (!d || !DRAW_TIMER_MODES.includes(mode)) return;
    d.timerMode = mode;
    if (mode === 'off') _stopDrawTimer();
    _saveDrawPrefs(d);
    _renderDraw();
  }

  function drawTimerStep(delta) {
    const d = state.draw;
    if (!d) return;
    d.timerSec = Math.max(5, Math.min(120, d.timerSec + delta));
    _saveDrawPrefs(d);
    _renderDrawSettings();
  }

  function drawStopMusic() { _stopDrawVideo(); _renderDraw(); }
  function drawReplayMusic() { const s = _drawCurrent(); if (s) { _playDrawSong(s); _renderDraw(); } }

  function drawQuit() {
    const d = state.draw;
    if (d && d.drawn.length && d.drawn.length < d.songs.length
      && !confirm('Quitter le tirage ? Le paquet sera perdu.')) return;
    go('home');
    state.draw = null;
  }

  async function drawAddSongs() {
    const d = state.draw;
    if (!d || d.adding) return;
    d.adding = true;
    _renderDraw();
    try {
      const { fresh, bank } = await _fetchMoreSongs(d.songs, d.deckSel);
      if (!fresh.length) { toast('Toutes les chansons de ces listes sont déjà dans le paquet', 'error'); return; }
      _markClassical(fresh, bank, d.deckSel);
      d.songs.push(...fresh);
      toast(`${fresh.length} chanson${fresh.length > 1 ? 's' : ''} ajoutée${fresh.length > 1 ? 's' : ''}`);
    } catch (e) {
      console.error('Ajout de chansons impossible :', e);
      toast('Ajout de chansons impossible', 'error');
    } finally {
      d.adding = false;
      if (state.draw === d) _renderDraw();
    }
  }

  // Musique : lecteur YouTube caché
  function _playDrawSong(song) {
    _stopDrawVideo();
    if (!song?.id) return;
    const wrap = $('draw-yt');
    if (window.YT?.Player) {
      wrap.innerHTML = '<div id="draw-yt-frame"></div>';
      state.drawYt = new YT.Player('draw-yt-frame', {
        videoId: song.id, width: '100%', height: '100%',
        playerVars: { autoplay: 1, start: SONG_START_SEC, rel: 0, playsinline: 1 },
        events: { onError: e => _onDrawVideoError(song.id, e.data) },
      });
    } else {
      wrap.innerHTML = `<iframe allow="autoplay; encrypted-media"
        src="https://www.youtube.com/embed/${encodeURIComponent(song.id)}?autoplay=1&start=${SONG_START_SEC}&rel=0"></iframe>`;
    }
    state.drawMusicOn = true;
  }

  function _stopDrawVideo() {
    try { state.drawYt?.destroy(); } catch {}
    state.drawYt = null;
    state.drawMusicOn = false;
    const w = $('draw-yt');
    if (w) w.innerHTML = '';
  }

  // Vidéo refusée par le lecteur : la carte est retirée et on tire la suivante
  function _onDrawVideoError(videoId, code) {
    if (![100, 101, 150].includes(code)) return;
    const d = state.draw;
    const cur = _drawCurrent();
    if (!d || d.revealed || cur?.id !== videoId) return;
    const reason = code === 100 ? 'introuvable ou privée' : 'lecture interdite sur les autres sites';
    if (_admin.isAdmin) _markUnplayable(videoId, `refusée par le lecteur : ${reason}`);
    d.drawn.pop();
    d.songs.splice(d.drawn.length, 1);   // la carte refusée sort du paquet
    toast('Vidéo indisponible : carte suivante');
    drawNext();
  }

  // ── Chrono du tirage ──
  function _startDrawTimerNow() {
    const d = state.draw;
    _stopDrawTimer();
    state.drawTimer = { end: Date.now() + d.timerSec * 1000, lastSec: null, done: false };
    state.drawTimer.interval = setInterval(_tickDrawTimer, 100);
    _tickDrawTimer();
  }

  function _stopDrawTimer() {
    if (state.drawTimer?.interval) clearInterval(state.drawTimer.interval);
    state.drawTimer = null;
  }

  function _tickDrawTimer() {
    const t = state.drawTimer;
    if (!t) return;
    const left = Math.max(0, Math.ceil((t.end - Date.now()) / 1000));
    if (left !== t.lastSec) {
      t.lastSec = left;
      if (left === 0) {
        clearInterval(t.interval);
        t.interval = null;
        t.done = true;
        _drawBeep(true);
        _renderDraw();   // « Temps écoulé ! » (un seul chrono par carte)
        return;
      }
      if (left <= DRAW_BEEP_FROM) _drawBeep(false);
    }
    _renderDrawClock();
  }

  // Un seul AudioContext, créé pendant un appui sur un bouton (sinon le navigateur le garde muet)
  function _drawAudio() {
    try {
      if (!state.drawAc) state.drawAc = new (window.AudioContext || window.webkitAudioContext)();
      state.drawAc.resume?.();
    } catch {}
    return state.drawAc;
  }

  // Bip fort (3 dernières secondes) ou long buzzer (fin du temps), fabriqués par le navigateur
  function _drawBeep(final) {
    const ac = _drawAudio();
    if (!ac) return;
    try {
      const t = ac.currentTime;
      const tones = final ? [[220, 'sawtooth'], [233, 'sawtooth'], [440, 'square']] : [[1046, 'square']];
      const dur = final ? 1.2 : 0.18;
      const vol = final ? 0.35 : 0.5;
      tones.forEach(([f, type]) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
        g.gain.setValueAtTime(vol, t + dur * 0.8);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(ac.destination);
        o.start(t);
        o.stop(t + dur + 0.05);
      });
    } catch {}
  }

  // ── Affichage du tirage ──
  function _renderDraw() {
    const d = state.draw;
    if (!d) return;
    const cur = _drawCurrent();
    const n = d.drawn.length, total = d.songs.length;
    const finished = n >= total && (!cur || d.revealed);

    $('draw-count').innerHTML = n
      ? `Carte <b>${n}</b> / ${total}`
      : `Paquet de <b>${total}</b> carte${total > 1 ? 's' : ''}`;

    // Carte en cours : cachée jusqu'à la révélation, puis tout
    let card = '';
    if (!cur) {
      card = `<div class="draw-face draw-back"><span class="draw-q">🎴</span>
        <p class="bh-hint">Appuie sur « Tirer une carte » : la musique démarre, la réponse reste cachée.</p></div>`;
    } else if (!d.revealed) {
      card = `<div class="draw-face draw-back"><span class="draw-q">🎵</span>
        <p class="bh-hint">Écoutez… puis « Révéler ».</p></div>`;
    } else {
      const decade = cur.year > 0 ? Bingo.decadeLabel(Bingo.decadeOf(cur.year)) : '?';
      const type = cur.type === 'solo' ? '👤 Solo' : cur.type === 'groupe' ? '👥 Groupe' : '❔ Solo ou groupe : inconnu';
      const period = cur.classical ? Bingo.periodOf(cur.year) : '';
      card = `<div class="draw-face draw-front">
        <div class="draw-year">${cur.year > 0 ? cur.year : '?'}</div>
        <div class="draw-title">${esc(cur.title || '')}</div>
        <div class="draw-artist">${esc(cur.artist || '')}</div>
        <div class="draw-chips">
          <span class="draw-chip">${esc(decade)}</span>
          <span class="draw-chip">${type}</span>
          ${period ? `<span class="draw-chip">🎻 ${esc(period)} (${esc(Bingo.periodRange(period))})</span>` : ''}
        </div>
      </div>`;
    }
    $('draw-card').innerHTML = card;

    // Boutons
    const acts = [];
    if (finished) {
      acts.push(`<p class="bh-big">🏁 Fin du paquet</p>`);
      acts.push(`<button class="btn-primary" onclick="App.drawAddSongs()" ${d.adding ? 'disabled' : ''}>
        ${d.adding ? 'Ajout…' : `➕ Ajouter ${BINGO_ADD_SONGS} chansons`}</button>`);
      acts.push(`<button class="btn-secondary" onclick="App.drawQuit()">Terminer</button>`);
    } else if (!cur || d.revealed) {
      acts.push(`<button class="btn-primary draw-main-btn" onclick="App.drawNext()">🎴 ${cur ? 'Tirer la suivante' : 'Tirer une carte'}</button>`);
    } else {
      if (d.timerMode === 'button' && !state.drawTimer) {
        acts.push(`<button class="btn-secondary" onclick="App.drawStartTimer()">⏱ Lancer le chrono</button>`);
      }
      acts.push(`<button class="btn-primary draw-main-btn" onclick="App.drawReveal()">👁 Révéler</button>`);
    }
    if (cur && !finished) {
      acts.push(state.drawMusicOn
        ? `<button class="btn-secondary" onclick="App.drawStopMusic()">⏹ Arrêter la musique</button>`
        : `<button class="btn-secondary" onclick="App.drawReplayMusic()">🔊 Réécouter</button>`);
    }
    $('draw-actions').innerHTML = acts.join('');

    _renderDrawClock();
    _renderDrawSettings();

    // Historique : les cartes déjà révélées (la carte en cours seulement après la révélation)
    const shown = d.revealed ? d.drawn : d.drawn.slice(0, -1);
    $('draw-history').innerHTML = shown.length ? `
      <details class="draw-hist">
        <summary>Cartes tirées (${shown.length})</summary>
        <ol reversed>${shown.slice().reverse().map(s => `
          <li><b>${s.year > 0 ? s.year : '?'}</b> · ${esc(s.title || '')} — ${esc(s.artist || '')}
            <span class="draw-hist-type">${s.type === 'solo' ? '👤' : s.type === 'groupe' ? '👥' : ''}</span></li>`).join('')}
        </ol>
      </details>` : '';
    // Garder l'historique ouvert d'une carte à l'autre
    const det = $('draw-history').querySelector('details');
    if (det) {
      det.open = !!state.drawHistOpen;
      det.addEventListener('toggle', () => { state.drawHistOpen = det.open; });
    }
  }

  function _renderDrawClock() {
    const el = $('draw-clock');
    if (!el) return;
    const t = state.drawTimer;
    if (!t) { el.innerHTML = ''; el.className = 'draw-clock'; return; }
    const left = Math.max(0, Math.ceil((t.end - Date.now()) / 1000));
    el.className = 'draw-clock' + (t.done ? ' done' : left <= DRAW_BEEP_FROM ? ' urgent' : '');
    el.innerHTML = t.done ? '⏰ Temps écoulé !' : `⏱ ${left}`;
  }

  function _renderDrawSettings() {
    const d = state.draw;
    if (!d) return;
    const opt = (v, label) => `<label class="mode-opt">
      <input type="radio" name="draw-timer-mode" value="${v}" ${d.timerMode === v ? 'checked' : ''}
        onchange="App.drawTimerMode('${v}')" /><span>${label}</span></label>`;
    $('draw-settings').innerHTML = `
      <label class="field-label">Chrono</label>
      <div class="mode-toggle">${opt('off', 'Désactivé')}${opt('draw', 'Au tirage')}${opt('button', 'Au bouton')}</div>
      ${d.timerMode === 'off' ? '' : `
      <div class="draw-sec">
        <div class="stepper">
          <button onclick="App.drawTimerStep(-5)">−</button>
          <span>${d.timerSec}</span>
          <button onclick="App.drawTimerStep(5)">+</button>
        </div>
        <span class="bh-hint">secondes · bips aux ${DRAW_BEEP_FROM} dernières</span>
      </div>`}`;
  }

  // ── Create game ────────────────────────────────────────────
  async function createGame() {
    if (_gameKind() === 'bingo') { await _createBingoGame(); return; }
    if (_gameKind() === 'draw') { await _createDrawGame(); return; }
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
    _showLobbyCode(code);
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
      _showLobbyCode(code);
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
    if (gs.mode === 'bingo') { _onBingoState(gs, currentScreen); return; }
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
    const players = Object.values(gs.players || {}).sort((a, b) => a.joinedAt - b.joinedAt);
    if (gs.mode === 'bingo') { _renderBingoLobby(gs, players); return; }
    $('lobby-waiting').textContent = "En attente d'autres joueurs…";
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

  // Lien pour rejoindre la partie (aussi affiché en entier dans la salle d'attente)
  function _joinUrl(code) {
    return window.location.origin + window.location.pathname + '?game=' + code;
  }

  function _showLobbyCode(code) {
    $('lobby-code').textContent = code;
    $('lobby-link').textContent = _joinUrl(code).replace(/^https?:\/\//, '');
  }

  function shareCode() {
    const url = _joinUrl(state.gameCode);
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
    if (state.gameState?.mode === 'bingo') { await _startBingoGame(); return; }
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
    if (!newYear || newYear < Game.MIN_YEAR || newYear > new Date().getFullYear()) {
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
    _victorySound();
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
    // Corrections faites par import : titre, artiste, solo/groupe propre à la chanson
    if (previous?.fixTitle) entry.fixTitle = previous.fixTitle;
    if (previous?.fixArtist) entry.fixArtist = previous.fixArtist;
    if (previous?.type) entry.type = previous.type;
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
    const st = { total: 0, playable: 0, noYear: 0, excluded: 0, unplayable: 0, toCheck: 0, noType: 0 };
    for (const e of Object.values(_libSongs)) {
      if (!e.playlists?.[plId]) continue;
      st.total++;
      if (!e.excluded && _missingArtistType(e)) st.noType++;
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
      st.noType && chip('warn', '⚠ ' + plural(st.noType, 'sans solo/groupe', 'sans solo/groupe')),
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
    _renderOrphans();
  }

  function renderLibrary() {
    const ids = Object.keys(_libPlaylists)
      .sort((a, b) => (_libPlaylists[a].name || '').localeCompare(_libPlaylists[b].name || ''));
    _renderOrphans();
    if (!ids.length) {
      $('lib-list').innerHTML = `<p class="lib-hint">Aucune liste pour l'instant : colle le lien d'une liste ci-dessus.</p>`;
      return;
    }
    $('lib-list').innerHTML = ids.map(id => {
      const p = _libPlaylists[id];
      return `
        <div class="lib-card">
          <div class="lib-card-head">
            <div class="lib-name">${esc(p.name)}${p.classical ? ' <span class="lib-classical-badge" title="Musique classique">🎻</span>' : ''}</div>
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
          <label class="lib-classical">
            <input type="checkbox" ${p.classical ? 'checked' : ''} onchange="App.setPlaylistClassical('${id}', this.checked)" />
            🎻 Musique classique <span class="lib-classical-hint">(face D du bingo)</span>
          </label>
          <div class="lib-actions">
            <button class="btn-primary lib-main-btn" onclick="App.openPlaylistSongs('${id}')">Chansons</button>
            <button class="btn-secondary lib-main-btn" onclick="App.syncLibraryPlaylist('${id}')">Synchroniser</button>
          </div>
        </div>`;
    }).join('');
  }

  // Case « 🎻 Musique classique » d'une liste (sert à la face D du bingo)
  async function setPlaylistClassical(plId, on) {
    if (!_admin.isAdmin || !_libPlaylists[plId]) return;
    try {
      await _multiUpdate({ [`playlists/${plId}/classical`]: on ? true : null });
      if (on) _libPlaylists[plId].classical = true; else delete _libPlaylists[plId].classical;
      if (_createData.playlists?.[plId]) _createData.playlists[plId] = { ..._libPlaylists[plId] };
      toast(on ? '🎻 Liste marquée « musique classique »' : 'Liste retirée de la musique classique');
    } catch (e) {
      console.error('Changement refusé :', e);
      toast('Changement refusé : es-tu bien administrateur ?', 'error');
    }
    renderLibrary();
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
    if (!row || !year || year < Game.MIN_YEAR || year > maxY) { toast(`Année entre ${Game.MIN_YEAR} et ${maxY}`, 'error'); return; }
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
      const changes = _importChanges(it);
      const same = it.entry.year === it.year && it.entry.source === 'manual' && !changes.length;
      return `<label class="imp-row${it.uncertain ? ' imp-uncertain' : ''}">
          <input type="checkbox" class="imp-check" data-i="${i}" ${it.uncertain || same ? '' : 'checked'} onchange="App.updateImportCount()" />
          <span class="imp-name">${name}${it.comment && info ? `<span class="imp-comment"> · ${esc(it.comment)}</span>` : ''}${
            changes.length ? `<span class="imp-changes">${changes.map(esc).join(' · ')}</span>` : ''}</span>
          <span class="imp-years">${current} → <b>${it.year}</b>${it.uncertain ? ' <span class="imp-q">?</span>' : ''}</span>
          ${same ? '<span class="imp-msg">déjà corrigée</span>' : ''}
        </label>`;
    }).join('');
    box.innerHTML = `<div class="imp-list">${rows}</div>
      <button class="btn-primary imp-apply" id="lib-import-apply" onclick="App.applyImport()"></button>`;
    updateImportCount();
  }

  // Ce qu'une ligne d'import change en plus de l'année (titre, artiste, solo/groupe)
  function _importChanges(it) {
    const e = it.entry, info = Game.displayInfo(e), out = [];
    if (it.title && it.title !== info.title) out.push(`titre → ${it.title}`);
    if (it.artist && it.artist !== info.artist) out.push(`artiste → ${it.artist}`);
    if (it.type && it.type !== e.type) out.push(it.type === 'solo' ? '👤 Solo' : '👥 Groupe');
    return out;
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
        if (it.type) entry.type = it.type;
        if (it.title) entry.fixTitle = it.title;
        if (it.artist) entry.fixArtist = it.artist;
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

  // Bouton « 🗑 Supprimer » : retire la fiche de la banque (toutes les listes, corrections comprises)
  async function deleteSong(n) {
    if (!_admin.isAdmin) return;
    const row = _checkRows.find(r => r.n === n);
    if (!row) return;
    const d = Game.displayInfo(row.entry);
    const others = Object.keys(row.entry.playlists || {})
      .filter(id => id !== _openPlaylistId && _libPlaylists[id])
      .map(id => `« ${_libPlaylists[id].name} »`);
    const msg = `Supprimer « ${d.title} » (${d.artist}) de la banque ?\n\n` +
      `Ses corrections seront perdues.` +
      (others.length ? `\nElle sera aussi retirée de : ${others.join(', ')}.` : '') +
      `\n\nSi elle est encore dans une playlist YouTube, elle reviendra à la prochaine synchronisation : ` +
      `retire-la aussi de YouTube.`;
    if (!confirm(msg)) return;
    try {
      await _multiUpdate({ ['songs/' + row.id]: null });
      _checkRows = _checkRows.filter(r => r !== row);
      $('scrow-' + row.n)?.remove();
      _renderCheckSummary();
      toast('Chanson supprimée');
    } catch (e) {
      console.error('Suppression refusée :', e);
      toast('Suppression refusée : es-tu bien administrateur ?', 'error');
    }
  }

  // Chansons de la banque qui ne sont plus dans aucune liste de la bibliothèque
  function _orphanSongIds() {
    return Object.entries(_libSongs)
      .filter(([, e]) => !Object.keys(e.playlists || {}).some(id => _libPlaylists[id]))
      .map(([id]) => id);
  }

  function _renderOrphans() {
    const el = $('lib-orphans');
    if (!el) return;
    const n = _admin.isAdmin ? _orphanSongIds().length : 0;
    el.innerHTML = n
      ? `<button class="btn-secondary songs-small" onclick="App.cleanOrphanSongs()">Nettoyer les chansons sans liste (${n})</button>`
      : '';
  }

  // Bouton « Nettoyer les chansons sans liste » (Bibliothèque)
  async function cleanOrphanSongs() {
    if (!_admin.isAdmin) return;
    const ids = _orphanSongIds();
    if (!ids.length) { _renderOrphans(); return; }
    const sample = ids.slice(0, 10).map(id => {
      const d = Game.displayInfo(_libSongs[id]);
      return `• ${d.title} — ${d.artist}`;
    });
    if (ids.length > 10) sample.push(`… et ${ids.length - 10} autre(s)`);
    const msg = `Supprimer ${ids.length} chanson(s) qui ne sont dans aucune liste de la bibliothèque ?\n\n` +
      `${sample.join('\n')}\n\nLeurs corrections seront perdues (si une liste les rajoute plus tard, ` +
      `l'année sera recherchée de nouveau).`;
    if (!confirm(msg)) return;
    try {
      await _multiUpdate(Object.fromEntries(ids.map(id => ['songs/' + id, null])));
      toast(`${ids.length} chanson(s) supprimée(s)`);
    } catch (e) {
      console.error('Nettoyage refusé :', e);
      toast('Nettoyage refusé : es-tu bien administrateur ?', 'error');
    }
    _renderOrphans();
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
           <input type="number" id="sc-year-${row.n}" min="${Game.MIN_YEAR}" max="${new Date().getFullYear()}" placeholder="Année" value="${e.source === 'manual' ? e.year : ''}" />
           <button class="btn-secondary songs-small" onclick="App.saveManualYear(${row.n})">Corriger</button>
           ${status === 'checkyear' ? `<button class="btn-secondary songs-small" onclick="App.confirmYear(${row.n})">✓ C'est correct</button>` : ''}
           <button class="btn-secondary songs-small" onclick="App.toggleExclude(${row.n})">${e.excluded ? '↩ Réintégrer' : '🚫 Exclure'}</button>
           <button class="btn-secondary songs-small" onclick="App.deleteSong(${row.n})">🗑 Supprimer</button>
         </div>`
      : '';

    return `
      <div class="song-check st-${status}" id="scrow-${row.n}">
        <div class="sc-head">
          <span class="sc-num">${row.n}</span>
          <a class="sc-yt-title" href="${ytUrl}" target="_blank" rel="noopener">${esc(e.title)}</a>
        </div>
        ${line('Titre retenu :', `<strong>${esc(Game.displayInfo(e).title) || '—'}</strong>`)}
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

  // Problème = année à régler, ou artiste ni solo ni groupe (sauf chanson exclue)
  function _isIssue(row) {
    const st = _rowStatus(row);
    if (st !== 'ok' && st !== 'manual') return true;
    return _missingArtistType(row.entry);
  }

  function _missingArtistType(entry) {
    const a = Game.artistInfo(entry, _libArtists);
    return !!a.name && !a.type;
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
    const onlyIssues = $('songs-only-issues').checked;
    const rows = onlyIssues ? _checkRows.filter(_isIssue) : _checkRows;
    $('songs-copy').textContent = onlyIssues ? 'Copier les problèmes' : 'Copier la liste';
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
      : a.source === 'song' ? 'propre à cette chanson'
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
    // Chanson qui a son propre type (import) : on corrige la chanson, pas tout l'artiste
    if (a.source === 'song') {
      try {
        await _multiUpdate({ [`songs/${row.id}/type`]: type });
        row.entry = _libSongs[row.id] || row.entry;
        _updateCheckRow(row);
      } catch (e) {
        console.error('Enregistrement refusé :', e);
        toast('Enregistrement refusé : es-tu bien administrateur ?', 'error');
      }
      return;
    }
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
    const onlyIssues = $('songs-only-issues').checked;
    const rows = onlyIssues ? _checkRows.filter(_isIssue) : _checkRows;
    if (!rows.length) { toast('Aucun problème à copier', 'error'); return; }
    const header = ['#', 'Titre YouTube', 'Chaîne', 'Titre retenu', 'Artiste retenu', 'Mise en ligne',
      'MB cherché', 'MB trouvé', 'Sortie retenue', 'Année MB', 'Année banque', 'Statut', 'Solo/groupe', 'Lien'];
    const clean = v => String(v ?? '').replace(/[\t\n]/g, ' ');
    const lines = rows.map(r => {
      const e = r.entry;
      const shown = Game.displayInfo(e);   // ce que le jeu affiche vraiment
      return [
        r.n, e.title, e.artist, shown.title, shown.artist, e.uploadYear, e.query, e.mbMatch,
        e.mbKind ? `${e.mbKind}${e.mbRelease ? ' « ' + e.mbRelease + ' »' : ''}` : '',
        e.mbYear || '', e.year || '', CHECK_LABELS[_rowStatus(r)] || '',
        { solo: 'Solo', groupe: 'Groupe' }[Game.artistInfo(e, _libArtists).type] || 'Inconnu',
        `https://www.youtube.com/watch?v=${r.id}`,
      ].map(clean).join('\t');
    });
    try {
      await navigator.clipboard.writeText([header.join('\t'), ...lines].join('\n'));
      toast(onlyIssues
        ? `${rows.length} problème${rows.length > 1 ? 's' : ''} copié${rows.length > 1 ? 's' : ''} !`
        : 'Liste copiée !');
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
    updateCreateCount, onGameKindChange, onBingoFaceChange, setPlaylistClassical,
    spinBingo, bingoResume, bingoReplayMusic, bingoReveal,
    bingoSetDraft, bingoChoose, bingoFinish, bingoTapCell, bingoJoker, bingoBonus, bingoRemove,
    bingoAnnounce, bingoEnd, bingoReplay, bingoAddSongs, bingoSetting, bingoToggleFix, bingoFixYear, bingoToggleOpen, bingoStopMusic, bingoJokerMode, onBingoJokerModeChange, bingoMusicMode,
    drawNext, drawReveal, drawStartTimer, drawTimerMode, drawTimerStep, drawStopMusic, drawReplayMusic, drawAddSongs, drawQuit,
    addLocalPlayer, startLocalGame, localReady,
    drawCard, _place, cancelCard,
    toggleYearCorrection, applyYearCorrection, resultNext,
    toggleInfo, toggleVideo,
    adminSignIn, adminSignOut, copyUid,
    openLibrary, addLibraryPlaylist, syncLibraryPlaylist, renameLibraryPlaylist, deleteLibraryPlaylist,
    saveLibraryRename, cancelLibraryRename, clearHistory, toggleFullscreen, saveLibraryCountry, toggleLibrarySettings,
    openPlaylistSongs, closePlaylistSongs, renderSongChecks, copySongChecks,
    retryFailedSongs, retryNotFoundSongs, saveManualYear, toggleExclude, deleteSong, cleanOrphanSongs, confirmYear,
    findArtistTypes, setArtistType,
    previewImport, updateImportCount, applyImport,
  };
})();
