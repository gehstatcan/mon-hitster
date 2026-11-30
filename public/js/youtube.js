// ─────────────────────────────────────────────────────────────
//  YOUTUBE MODULE
// ─────────────────────────────────────────────────────────────

const YouTube = (() => {


  // ── Extraction d'année depuis le titre ────────────────────
  // Ex: "Africa - Toto (1982)", "Take On Me [1985]", "Song • 2019"
  function extractYearFromTitle(title, maxYear) {
    const matches = [...title.matchAll(/\b(19[5-9]\d|20[0-2]\d)\b/g)];
    for (const m of matches) {
      const y = parseInt(m[1]);
      if (y >= 1950 && y <= maxYear) return y;
    }
    return null;
  }

  // ── Extraction d'IDs depuis des URLs de playlists ─────────
  function extractPlaylistIds(text) {
    const ids = [];
    for (const line of text.split('\n')) {
      const match = line.match(/[?&]list=([A-Za-z0-9_-]+)/);
      if (match) ids.push(match[1]);
    }
    return ids;
  }

  // Playlists auto-générées par YTM/YouTube (privées, nécessitent OAuth)
  const RESTRICTED_PREFIXES = ['LR', 'LM', 'RD', 'LL', 'FL', 'WL'];

  function isRestrictedPlaylist(id) {
    return RESTRICTED_PREFIXES.some(p => id.startsWith(p));
  }

  // ── Récupère les dates d'upload réelles via videos.list (par lots de 50) ──
  async function fetchVideoUploadYears(videoIds, apiKey) {
    const years = {};
    for (let i = 0; i < videoIds.length; i += 50) {
      const batch = videoIds.slice(i, i + 50).join(',');
      try {
        const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${batch}&key=${apiKey}`;
        const r = await fetch(url);
        if (!r.ok) break;
        const data = await r.json();
        for (const v of (data.items || [])) {
          years[v.id] = parseYear(v.snippet?.publishedAt);
        }
      } catch { break; }
    }
    return years;
  }

  // ── Fetch playlists publiques (clé API seule, pas d'OAuth) ─
  // Retourne { songs, warnings }
  async function fetchPublicPlaylists(playlistIds, apiKey, onProgress, maxYear, minYear, percentages) {
    const rawByPlaylist = {};
    const warnings = [];

    for (const id of playlistIds) {
      if (isRestrictedPlaylist(id)) {
        warnings.push(`La playlist "${id.slice(0, 8)}…" est une playlist privée YouTube Music (${id.slice(0, 2)}…). Crée une playlist manuelle et rends-la publique ou non répertoriée.`);
        continue;
      }

      rawByPlaylist[id] = [];
      onProgress && onProgress(`Chargement playlist…`);
      let pageToken = '';
      let page = 0;
      while (page < 20) {
        try {
          const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${id}&maxResults=50${pageToken ? '&pageToken=' + pageToken : ''}&key=${apiKey}`;
          const r = await fetch(url);
          if (!r.ok) {
            const err = await r.json().catch(() => ({}));
            const apiMsg = err?.error?.message || '';
            const hint = apiMsg.toLowerCase().includes('key') ? ' — Vérifie ta clé API YouTube dans le formulaire.' : (r.status === 404 ? ' — Playlist introuvable ou privée.' : '');
            warnings.push(`Playlist inaccessible (${r.status}${apiMsg ? ' — ' + apiMsg : ''}${hint})`);
            break;
          }
          const data = await r.json();
          if (!data.items?.length) break;
          for (const item of data.items) {
            const sn = item.snippet;
            const videoId = sn.resourceId?.videoId;
            if (!videoId || sn.title === 'Private video' || sn.title === 'Deleted video') continue;
            rawByPlaylist[id].push({
              id: videoId,
              title: sn.title,
              artist: cleanArtist(sn.videoOwnerChannelTitle || sn.channelTitle),
              thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || null,
            });
          }
          const total = Object.values(rawByPlaylist).reduce((n, pl) => n + pl.length, 0);
          onProgress && onProgress(`${total} chansons chargées…`);
          pageToken = data.nextPageToken || '';
          if (!pageToken) break;
          page++;
        } catch (e) {
          warnings.push(`Erreur réseau pour la playlist "${id.slice(0, 8)}…".`);
          break;
        }
      }
    }

    const allRaw = Object.values(rawByPlaylist).flat();

    // Récupère les vraies dates d'upload pour les vidéos sans année dans le titre
    const noTitleYear = allRaw.filter(s => extractYearFromTitle(s.title, maxYear) === null);
    onProgress && onProgress(`Vérification des années…`);
    const uploadYears = noTitleYear.length
      ? await fetchVideoUploadYears(noTitleYear.map(s => s.id), apiKey)
      : {};

    const yearMin = minYear || 1950;

    // Construit les chansons avec années, groupées par playlist, filtrées par année
    const songsByPlaylist = Object.values(rawByPlaylist).map(raw =>
      raw.map(s => {
        const titleYear = extractYearFromTitle(s.title, maxYear);
        const uploadYear = uploadYears[s.id] ?? null;
        return { ...s, year: titleYear ?? uploadYear, yearSource: titleYear !== null ? 'title' : 'upload' };
      }).filter(s => s.year && s.year >= yearMin && s.year <= maxYear)
    ).filter(pl => pl.length > 0);

    // Sélection proportionnelle selon les pourcentages
    let songs;
    if (songsByPlaylist.length <= 1) {
      songs = songsByPlaylist.flat();
    } else {
      // Normalise les pourcentages (gère total ≠ 100% et percentages manquants)
      const rawPcts = songsByPlaylist.map((_, i) => (percentages?.[i] ?? 1) || 1);
      const totalPct = rawPcts.reduce((a, b) => a + b, 0);
      const normPct = rawPcts.map(p => p / totalPct);

      // Trouve le maximum de chansons total respectant les proportions de chaque playlist
      const maxTotal = Math.min(...songsByPlaylist.map((pl, i) =>
        Math.floor(pl.length / normPct[i])
      ));

      songs = songsByPlaylist.flatMap((pl, i) =>
        shuffle(pl).slice(0, Math.max(1, Math.round(maxTotal * normPct[i])))
      );
    }

    return { songs, warnings };
  }

  // ── Cache localStorage pour les IDs trouvés via recherche ──
  const CACHE_KEY = 'hitster_vid_cache_v1';
  const MB_CACHE_KEY = 'hitster_mb_cache_v2'; // v2 : utilise first-release-date

  function getCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); }
    catch { return {}; }
  }

  function saveCache(cache) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); }
    catch {}
  }

  function getMbCache() {
    try { return JSON.parse(localStorage.getItem(MB_CACHE_KEY) || '{}'); }
    catch { return {}; }
  }

  function saveMbCache(cache) {
    try { localStorage.setItem(MB_CACHE_KEY, JSON.stringify(cache)); }
    catch {}
  }

  // ── MusicBrainz : année de sortie réelle ──────────────────
  async function lookupYearMB(title, artist) {
    const cacheKey = `${artist}|||${title}`;
    const cache = getMbCache();
    if (cache[cacheKey]) return cache[cacheKey];

    try {
      // Nettoie les parenthèses/crochets et normalise les apostrophes typographiques
      const artistClean = cleanArtist(artist).replace(/[\u2018\u2019\u201A\u201B\u02BC']/g, "'");
      const artistEscaped = artistClean.replace(/[.*+?()^$|\\]/g, '\\$&');
      let cleanTitle = title
        .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim()
        .replace(/[\u2018\u2019\u201A\u201B\u02BC']/g, "'")
        .replace(new RegExp(`^${artistEscaped}\\s*[-–—:]\\s*`, 'i'), '').trim();
      // Extraction artiste/titre depuis le titre vidéo (channel tiers != artiste)
      let queryArtist = artistClean;
      const dashMatch = cleanTitle.match(/^(.+?)\s+[-\u2013\u2014_]+\s*(.+?)[-\u2013\u2014_]*\s*$/);
      const quoteMatch = !dashMatch && cleanTitle.match(/^(.+?)\s+"([^"]+)"/);
      if (dashMatch) {
        queryArtist = dashMatch[1].replace(/[\u2018\u2019\u201A\u201B\u02BC']/g, "'").trim();
        cleanTitle = dashMatch[2].replace(/[\u2018\u2019\u201A\u201B\u02BC']/g, "'").trim();
      } else if (quoteMatch) {
        queryArtist = quoteMatch[1].replace(/[\u2018\u2019\u201A\u201B\u02BC']/g, "'").trim();
        cleanTitle = quoteMatch[2];
      }
      const safeTitle = cleanTitle.replace(/"/g, '');
      const q = encodeURIComponent(`recording:"${safeTitle}" AND artist:"${queryArtist}"`);
      console.log('[MB] query:', decodeURIComponent(q));
      const url = `https://musicbrainz.org/ws/2/recording?query=${q}&fmt=json&limit=5`;
      const r = await fetch(url, {
        headers: { 'User-Agent': 'Hitster-YouTube/1.0 (opensource-game)' },
      });
      if (!r.ok) return null;
      const data = await r.json();

      // Trouve l'année de première sortie
      const maxY = new Date().getFullYear();
      function checkYear(y) {
        if (y && y >= 1950 && y <= maxY) {
          if (!earliest || y < earliest) earliest = y;
        }
      }
      let earliest = null;
      for (const rec of (data.recordings || [])) {
        // first-release-date est pré-calculé par MusicBrainz et plus fiable que les releases
        if (rec['first-release-date']) checkYear(parseInt(rec['first-release-date'].slice(0, 4)));
        for (const rel of (rec.releases || [])) {
          if (rel.date) checkYear(parseInt(rel.date.slice(0, 4)));
        }
      }

      console.log('[MB] année:', earliest ?? 'introuvable');
      if (earliest) {
        cache[cacheKey] = earliest;
        saveMbCache(cache);
      }
      return earliest;
    } catch {
      return null;
    }
  }

  //   1. L'ID est déjà dans la chanson → retourne-le
  //   2. Cache local → retourne-le
  //   3. Recherche YouTube API → met en cache et retourne
  //   4. Pas de clé API → retourne null
  async function resolveVideoId(song, apiKey) {
    if (song.id) return song.id;

    const key = `${song.artist}|||${song.title}`;
    const cache = getCache();
    if (cache[key]) return cache[key];

    if (!apiKey) return null;

    try {
      const q = encodeURIComponent(`${song.artist} ${song.title} official`);
      const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${q}&type=video&videoCategoryId=10&maxResults=1&key=${apiKey}`;
      const r = await fetch(url);
      if (!r.ok) return null;
      const data = await r.json();
      const videoId = data.items?.[0]?.id?.videoId;
      if (videoId) {
        cache[key] = videoId;
        saveCache(cache);
      }
      return videoId || null;
    } catch {
      return null;
    }
  }

  // ── Helpers ────────────────────────────────────────────────
  async function ytFetch(url, apiKey, accessToken = null) {
    const headers = {};
    if (accessToken) headers['Authorization'] = 'Bearer ' + accessToken;
    const sep = url.includes('?') ? '&' : '?';
    const r = await fetch(url + sep + 'key=' + apiKey, { headers });
    if (!r.ok) throw new Error(`YouTube API ${r.status}: ${await r.text()}`);
    return r.json();
  }

  function parseYear(isoDate) {
    return isoDate ? new Date(isoDate).getFullYear() : null;
  }

  function cleanArtist(name) {
    return (name || '').replace(/\s*-\s*Topic$/i, '').trim();
  }

  function dedupe(arr) {
    const seen = new Set();
    return arr.filter(s => { if (seen.has(s.id + s.title)) return false; seen.add(s.id + s.title); return true; });
  }

  function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ── Fetch liked videos (needs OAuth) ──────────────────────
  async function fetchLiked(apiKey, accessToken, onProgress) {
    let songs = [], pageToken = '', page = 0;
    while (page < 10) {
      const url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=50${pageToken ? '&pageToken=' + pageToken : ''}`;
      const data = await ytFetch(url, apiKey, accessToken);
      if (!data.items?.length) break;
      for (const v of data.items) {
        const sn = v.snippet;
        songs.push({
          id: v.id,
          title: sn.title,
          artist: cleanArtist(sn.channelTitle),
          thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url,
          year: parseYear(sn.publishedAt),
        });
      }
      onProgress && onProgress(`Chansons likées : ${songs.length} chargées…`);
      pageToken = data.nextPageToken || '';
      if (!pageToken) break;
      page++;
    }
    return songs;
  }

  // ── Fetch playlist videos ──────────────────────────────────
  async function fetchPlaylists(apiKey, accessToken, onProgress) {
    const headers = accessToken ? { 'Authorization': 'Bearer ' + accessToken } : {};
    let playlists = [], ptk = '';
    while (true) {
      const url = `https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=50${ptk ? '&pageToken=' + ptk : ''}&key=${apiKey}`;
      const r = await fetch(url, { headers });
      const data = await r.json();
      if (!data.items?.length) break;
      playlists = playlists.concat(data.items);
      ptk = data.nextPageToken || '';
      if (!ptk) break;
    }

    let songs = [];
    for (const pl of playlists.slice(0, 8)) {
      onProgress && onProgress(`Playlist "${pl.snippet.title}"…`);
      let ptk2 = '';
      while (true) {
        const url = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${pl.id}&maxResults=50${ptk2 ? '&pageToken=' + ptk2 : ''}&key=${apiKey}`;
        const r = await fetch(url, { headers });
        const data = await r.json();
        if (!data.items?.length) break;
        for (const item of data.items) {
          const sn = item.snippet;
          if (sn.resourceId?.videoId) {
            songs.push({
              id: sn.resourceId.videoId,
              title: sn.title,
              artist: sn.videoOwnerChannelTitle || sn.channelTitle,
              thumb: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url,
              year: parseYear(sn.publishedAt),
            });
          }
        }
        ptk2 = data.nextPageToken || '';
        if (!ptk2) break;
      }
    }
    return songs;
  }

  // ── Main load function ─────────────────────────────────────
  async function loadSongs({ apiKey, accessToken, useLiked, usePlaylists, playlistUrls, playlistPcts, minYear, onProgress }) {
    let songs = [];
    const maxYear = new Date().getFullYear() - 3;

    // Playlists publiques collées par l'utilisateur (clé API seule)
    const playlistWarnings = [];
    if (playlistUrls) {
      const ids = extractPlaylistIds(playlistUrls);
      if (ids.length) {
        if (!apiKey) {
          playlistWarnings.push('Clé API YouTube requise pour charger les playlists.');
        } else {
          try {
            onProgress && onProgress('Chargement des playlists…');
            const result = await fetchPublicPlaylists(ids, apiKey, onProgress, maxYear, minYear, playlistPcts);
            songs = songs.concat(result.songs);
            playlistWarnings.push(...result.warnings);
          } catch (e) {
            console.warn('Playlist fetch error:', e.message);
          }
        }
      }
    }

    // Chansons likées / playlists privées via OAuth
    if (apiKey) {
      try {
        if (useLiked && accessToken) {
          onProgress && onProgress('Chargement des chansons likées…');
          songs = songs.concat(await fetchLiked(apiKey, accessToken, onProgress));
        }
        if (usePlaylists && accessToken) {
          onProgress && onProgress('Chargement des playlists privées…');
          songs = songs.concat(await fetchPlaylists(apiKey, accessToken, onProgress));
        }
      } catch (e) {
        console.warn('YouTube API error:', e.message);
      }
    }

    const yearMin = minYear || 1950;
    songs = dedupe(songs).filter(s => s.year && s.year >= yearMin && s.year <= maxYear);

    onProgress && onProgress(`${songs.length} chansons prêtes !`);
    return { songs: shuffle(songs), warnings: playlistWarnings };
  }

  // ── OAuth ──────────────────────────────────────────────────
  function startOAuth(clientId) {
    const scopes = 'https://www.googleapis.com/auth/youtube.readonly';
    const redirectUri = encodeURIComponent(window.location.origin + window.location.pathname);
    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirectUri}&response_type=token&scope=${encodeURIComponent(scopes)}&prompt=consent`;
    window.location.href = url;
  }

  function getTokenFromHash() {
    const hash = window.location.hash.substring(1);
    const params = new URLSearchParams(hash);
    return params.get('access_token') || null;
  }

  async function fetchPlaylistName(playlistId, apiKey) {
    if (!playlistId || !apiKey) return null;
    try {
      const url = `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(playlistId)}&key=${encodeURIComponent(apiKey)}`;
      const r = await fetch(url);
      if (!r.ok) return null;
      const data = await r.json();
      return data.items?.[0]?.snippet?.title || null;
    } catch { return null; }
  }

  return { loadSongs, resolveVideoId, lookupYearMB, fetchPlaylistName, startOAuth, getTokenFromHash };
})();
