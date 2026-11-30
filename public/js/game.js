// ─────────────────────────────────────────────────────────────
//  GAME LOGIC (pure, no DOM)
// ─────────────────────────────────────────────────────────────

const Game = (() => {

  const PLAYER_COLORS = ['#e8ff47','#47ffe8','#ff4778','#ff8c47','#b847ff','#47b8ff'];

  // Code de partie : 4 lettres au hasard (sans I ni O, trop proches de 1 et 0)
  // → 24^4 = 331 776 codes possibles. app.js vérifie qu'il n'est pas déjà pris.
  function makeCode() {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
    return code;
  }

  function makePlayerId() {
    return Math.random().toString(36).slice(2, 10);
  }

  // Build initial game state stored in Firebase
  // hostUid : identifiant Firebase de l'hôte. Les règles de la base n'autorisent
  // à modifier la partie que l'hôte et les membres (members/<uid> = true).
  function createGameState({ hostId, hostUid, hostName, winScore, songs, showInfo, showVideo, listenSec }) {
    const maxYear = new Date().getFullYear() - 10;
    const anchorYear = 1979 + Math.floor(Math.random() * (maxYear - 1979 + 1));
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

  function addPlayer(state, playerId, name, uid) {
    const count = Object.keys(state.players).length;
    return {
      ...state,
      players: {
        ...state.players,
        [playerId]: {
          id: playerId,
          uid: uid || '',
          name,
          color: PLAYER_COLORS[count % PLAYER_COLORS.length],
          score: 0,
          turnsPlayed: 0,
          timeline: [{ year: state.anchorYear, isAnchor: true }],
          joinedAt: Date.now(),
          isHost: false,
          eliminated: false,
        }
      }
    };
  }

  // Tous les joueurs triés par ordre d'arrivée
  function getPlayerOrder(state) {
    return Object.values(state.players)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map(p => p.id);
  }

  // Joueurs encore en jeu (non éliminés)
  function getActiveOrder(state) {
    return Object.values(state.players)
      .filter(p => !p.eliminated)
      .sort((a, b) => a.joinedAt - b.joinedAt)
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
      .sort((a, b) => a.joinedAt - b.joinedAt)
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
      .sort((a, b) => a.joinedAt - b.joinedAt)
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

  return {
    makeCode,
    makePlayerId,
    createGameState,
    addPlayer,
    getPlayerOrder,
    getActiveOrder,
    getCurrentPlayerId,
    getCurrentSong,
    checkPlacement,
    applyResult,
    getScoresSorted,
    PLAYER_COLORS,
  };
})();
