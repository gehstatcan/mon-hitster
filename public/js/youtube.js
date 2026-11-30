// ─────────────────────────────────────────────────────────────
//  YOUTUBE MODULE
// ─────────────────────────────────────────────────────────────

const YouTube = (() => {

  // Note : on n'utilise volontairement PAS l'année écrite dans le titre
  // (« [Remastered 2015] », « Live 1994 »…) : c'est trop souvent celle d'une
  // réédition. L'année provisoire est celle de la mise en ligne, et l'année
  // réelle vient de MusicBrainz.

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
  // all = true : toutes les chansons, sans filtre d'années ni sélection par pourcentage
  // (utilisé par l'outil qui remplit la banque de chansons)
  async function fetchPublicPlaylists(playlistIds, apiKey, onProgress, maxYear, minYear, percentages, all = false) {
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

    // Récupère les dates de mise en ligne (année provisoire, à confirmer par MusicBrainz)
    onProgress && onProgress(`Vérification des années…`);
    const uploadYears = allRaw.length
      ? await fetchVideoUploadYears(allRaw.map(s => s.id), apiKey)
      : {};

    const yearMin = minYear || 1950;

    // Construit les chansons avec années, groupées par playlist, filtrées par année
    const songsByPlaylist = Object.values(rawByPlaylist).map(raw =>
      raw.map(s => ({ ...s, year: uploadYears[s.id] ?? null, yearSource: 'upload' }))
      .filter(s => all || (s.year && s.year >= yearMin && s.year <= maxYear))
    ).filter(pl => pl.length > 0);

    // Sélection proportionnelle selon les pourcentages
    let songs;
    if (all || songsByPlaylist.length <= 1) {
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
  const MB_CACHE_KEY = 'hitster_mb_cache_v3'; // v3 : single d'abord, puis enregistrement filtré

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
  //
  // Stratégie (testée sur Take On Me, Africa, Gens du pays…) :
  //   1. Chercher un SINGLE (release-group) : réponse légère, bonne date
  //      pour les succès.
  //   2. Sinon, chercher l'ENREGISTREMENT (recording) et garder la plus
  //      ancienne sortie qui n'est ni une compilation, ni un live, ni un remix…
  // Les bandes originales de film sont volontairement gardées.

  const MB_API = 'https://musicbrainz.org/ws/2/';
  const MB_MIN_GAP_MS = 2000;   // MusicBrainz accepte ~1 requête/s ; on reste prudent
  const MB_TIMEOUT_MS = 15000;  // au-delà, la requête est abandonnée (chanson « à reprendre »)

  // Types secondaires de disques qui donnent de fausses dates
  const MB_BAD_SECONDARY = ['compilation', 'live', 'remix', 'dj-mix', 'demo', 'mixtape/street', 'interview'];

  // Mots qui signalent une autre version que l'originale
  const VERSION_WORDS = /\b(live|en direct|en concert|remix|demo|démo|acoustic|acoustique|instrumental|karaok[eé]|unplugged|cover)\b/i;

  // Mentions YouTube qui ne font pas partie du titre de la chanson
  const TITLE_NOISE = [
    /\b(official|officiel(le)?)\s*(music\s*)?(video|vidéo|audio|clip|lyric video|visuali[sz]er)\b/gi,
    /\b(clip|vidéo|video|audio)\s+officiel(le)?\b/gi,
    /\b(lyric video|lyrics?|paroles)\b/gi,
    /\b(hd|hq|4k)\b/gi,
    /\b(\d{4}\s*)?remaster(ed|isé|isée)?(\s*\d{4})?(\s*version)?\b/gi,
    /\b(vid[ée]o\s*-?\s*clip|vid[ée]oclip)\b/gi,
    /\b(avec\s+)?sous[-\s]titres?\b|\bsubtitles?\b/gi,
    /\bofficiel(le)?\b/gi,
  ];
  const FEAT = /\s*\b(ft|feat|featuring)\b\.?\s+.*$/i;
  const APOSTROPHES = /[\u2018\u2019\u201A\u201B\u02BC']/g;

  // Retire les séparateurs restés seuls au début ou à la fin
  function trimSeparators(s) {
    return s.replace(/^[\s\-–—_|:;\/•·]+/, '').replace(/[\s\-–—_|:;\/•·]+$/, '').replace(/\s{2,}/g, ' ');
  }

  // Forme simplifiée pour comparer deux textes : minuscules, sans accents,
  // sans parenthèses ni ponctuation. « (I Can't Get No) Satisfaction » → « satisfaction »
  function norm(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  // Déduit l'artiste et le titre à chercher à partir du titre de la vidéo
  // et du nom de la chaîne.
  //   « Toto - Africa (Official Video) » / TotoVEVO → Toto / Africa
  //   « Gilles Vigneault -GENS DU PAYS- »           → Gilles Vigneault / GENS DU PAYS
  // Renvoie aussi `artists` : l'artiste complet et l'artiste principal seul
  // (« Daft Punk & Pharrell » → Daft Punk), pour la recherche.
  function parseArtistTitle(title, artist) {
    const channel = cleanArtist(artist)
      .replace(/\s*(VEVO|Official|Officiel)$/i, '')
      .replace(APOSTROPHES, "'").trim();

    let t = String(title || '')
      .replace(/\s*[\(\[][^\)\]]*[\)\]]/g, ' ')   // (Official Video), [HD], (feat. X)…
      .replace(APOSTROPHES, "'")
      // Autres séparateurs vus sur YouTube → « - » : émoji, « : », « ; », « | », « / » entourés d'espaces
      .replace(/\p{Extended_Pictographic}/gu, ' - ')
      .replace(/\s+[:;|\/•·]\s+/g, ' - ');
    for (const re of TITLE_NOISE) t = t.replace(re, ' ');
    t = trimSeparators(t);

    // Retire le nom de la chaîne s'il est en tête : « Toto - Africa » avec la chaîne Toto
    const channelEscaped = channel.replace(/[.*+?()^$|\\[\]{}]/g, '\\$&');
    if (channel) t = t.replace(new RegExp(`^${channelEscaped}\\s*[-–—:]\\s*`, 'i'), '');

    // « Artiste - Titre » ou « Artiste "Titre" » dans le titre de la vidéo
    let qArtist = channel;
    const dashMatch = t.match(/^(.+?)\s+[-–—_]+\s*(.+)$/);
    const quoteMatch = !dashMatch && t.match(/^(.+?)\s+"([^"]+)"/);
    if (dashMatch && channel && norm(dashMatch[2]) === norm(channel)) {
      // Format inversé « Titre - Artiste » : « Africa - Toto » sur la chaîne Toto
      qArtist = dashMatch[2];
      t = dashMatch[1];
    } else if (dashMatch) {
      qArtist = dashMatch[1];
      t = dashMatch[2];
    } else if (quoteMatch) {
      qArtist = quoteMatch[1];
      t = quoteMatch[2];
    }

    qArtist = trimSeparators(qArtist.replace(FEAT, ''));

    // Artiste répété : « The Beatles - The Beatles - Hey Jude » → Hey Jude
    const artistEscaped = qArtist.replace(/[.*+?()^$|\\[\]{}]/g, '\\$&');
    const repeated = new RegExp(`^${artistEscaped}\\s*[-–—:]\\s*`, 'i');
    while (qArtist && repeated.test(t)) t = t.replace(repeated, '');

    // Deuxième « - » : « My Heart Will Go On - Titanic » → My Heart Will Go On
    t = t.split(/\s+[-–—]\s+/)[0];

    // Année collée en fin de titre : « L'aigle noir 1992 » (mais « 1999 » seul reste)
    t = t.replace(/(\S)\s+(19[5-9]\d|20[0-4]\d)\s*$/, '$1');

    // Artiste en fin de titre : « Les Etoiles Filantes des Cowboys Fringants »,
    // « Africa by Toto » (l'article de l'artiste peut être contracté : des = de + les)
    for (const a of [qArtist, channel]) {
      const core = a.replace(/^(the|les|le|la)\s+|^l'/i, '');
      if (!core) continue;
      const coreEscaped = core.replace(/[.*+?()^$|\\[\]{}]/g, '\\$&');
      t = t.replace(new RegExp(`\\s+(?:de|des|du|d'|by|par)\\s*(?:the\\s+|les\\s+|le\\s+|la\\s+|l')?${coreEscaped}\\s*$`, 'i'), '');
    }

    t = trimSeparators(t.replace(FEAT, '').replace(/"/g, ''));

    const mainArtist = trimSeparators(qArtist.split(/\s+(?:&|and|et|x|\/)\s+|,\s*/i)[0]);
    const artists = [...new Set([qArtist, mainArtist].filter(Boolean))];

    // Variante inversée « Titre - Artiste », essayée seulement si rien n'est trouvé
    const reversedByChannel = dashMatch && channel && norm(dashMatch[2]) === norm(channel);
    const alt = dashMatch && !reversedByChannel && t && qArtist
      ? { artist: t, title: qArtist, artists: [t] }
      : null;
    return { artist: qArtist, title: t, artists, alt };
  }

  // ── File d'attente : au plus une requête MusicBrainz toutes les 2 s ──
  let _mbQueue = Promise.resolve();
  let _mbLastCall = 0;

  function mbFetch(path) {
    const run = _mbQueue.then(async () => {
      const wait = _mbLastCall + MB_MIN_GAP_MS - Date.now();
      if (wait > 0) await new Promise(res => setTimeout(res, wait));
      _mbLastCall = Date.now();
      // Limite de 15 s : une requête sans réponse ne doit pas bloquer toute la file
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), MB_TIMEOUT_MS);
      try {
        return await fetch(MB_API + path, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
      } catch (e) {
        throw new Error(e.name === 'AbortError' ? 'délai dépassé (15 s)' : (e.message || 'erreur réseau'));
      } finally {
        clearTimeout(timer);
      }
    });
    _mbQueue = run.catch(() => {});
    return run;
  }

  // Recherche MusicBrainz, avec 2 nouveaux essais si le serveur répond 503 (trop de requêtes)
  async function mbSearch(entity, query, limit = 25) {
    const path = `${entity}?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`;
    console.log('[MB]', entity, query);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await mbFetch(path);
      if (r.ok) return r.json();
      if (r.status !== 503 || attempt === 3) throw new Error(`HTTP ${r.status}`);
      await new Promise(res => setTimeout(res, 1500 * attempt));
    }
  }

  // ── Filtres communs ──
  function yearOf(date) {
    const y = parseInt(String(date || '').slice(0, 4));
    return y >= 1950 && y <= new Date().getFullYear() ? y : null;
  }

  function creditText(credits) {
    return (credits || []).map(a => a.name + (a.joinphrase || '')).join('');
  }

  // Le titre MusicBrainz correspond-il au titre cherché ?
  // Accepte aussi les singles doubles : « Take On Me / Love Is Reason »
  function titleMatches(mbTitle, query) {
    const q = norm(query.title);
    return String(mbTitle || '').split(/\s+\/\s+/).some(part => norm(part) === q);
  }

  // L'artiste MusicBrainz correspond-il ? (écarte les reprises par d'autres artistes)
  function artistMatches(credits, query) {
    const names = [creditText(credits), ...(credits || []).map(a => a.name)].map(norm).filter(Boolean);
    return query.artists.map(norm).filter(Boolean).some(q =>
      names.some(n => n === q || n.includes(q) || q.includes(n)));
  }

  // Autre version (live, remix…) alors que la vidéo YouTube n'en parle pas ?
  function isOtherVersion(text, ytTitle) {
    return VERSION_WORDS.test(text || '') && !VERSION_WORDS.test(ytTitle || '');
  }

  function hasBadSecondary(types) {
    return (types || []).some(t => MB_BAD_SECONDARY.includes(String(t).toLowerCase()));
  }

  // Lucene : un artiste complet OU l'artiste principal seul
  function artistClause(query) {
    const parts = query.artists.map(a => `artist:"${a.replace(/["\\]/g, '')}"`);
    return parts.length > 1 ? `(${parts.join(' OR ')})` : parts[0];
  }

  // Étape 1 : le single le plus ancien
  async function findSingle(query, ytTitle) {
    const safeTitle = query.title.replace(/["\\]/g, '');
    const data = await mbSearch('release-group',
      `releasegroup:"${safeTitle}" AND ${artistClause(query)} AND primarytype:single`);
    let best = null;
    for (const g of (data['release-groups'] || [])) {
      const year = yearOf(g['first-release-date']);
      if (!year) continue;
      if (!titleMatches(g.title, query) || !artistMatches(g['artist-credit'], query)) continue;
      if (hasBadSecondary(g['secondary-types']) || isOtherVersion(g.title, ytTitle)) continue;
      if (!best || year < best.year) {
        best = { year, title: g.title, artist: creditText(g['artist-credit']), kind: 'single', release: g.title };
      }
    }
    return best;
  }

  // Étape 2 : l'enregistrement, en gardant la plus ancienne « vraie » sortie
  async function findRecording(query, ytTitle) {
    const safeTitle = query.title.replace(/["\\]/g, '');
    const data = await mbSearch('recording',
      `recording:"${safeTitle}" AND ${artistClause(query)} AND NOT comment:live`);
    let best = null;      // meilleure sortie qui passe tous les filtres
    let fallback = null;  // à défaut : date de première sortie de l'enregistrement
    for (const rec of (data.recordings || [])) {
      if (!titleMatches(rec.title, query) || !artistMatches(rec['artist-credit'], query)) continue;
      if (isOtherVersion(`${rec.title} ${rec.disambiguation || ''}`, ytTitle)) continue;
      const base = { title: rec.title, artist: creditText(rec['artist-credit']) };

      for (const rel of (rec.releases || [])) {
        const year = yearOf(rel.date);
        const rg = rel['release-group'] || {};
        if (!year || String(rel.status || '').toLowerCase() === 'bootleg') continue;
        if (hasBadSecondary(rg['secondary-types'])) continue;
        if (!best || year < best.year) {
          best = { ...base, year, kind: String(rg['primary-type'] || 'disque').toLowerCase(), release: rel.title };
        }
      }

      const firstYear = yearOf(rec['first-release-date']);
      if (firstYear && (!fallback || firstYear < fallback.year)) {
        fallback = { ...base, year: firstYear, kind: 'date approximative', release: null, approx: true };
      }
    }
    return best || fallback;
  }

  // Interroge MusicBrainz sans passer par le cache.
  // Renvoie { year, query, match: {title, artist, year, kind, release, approx} | null, error }
  async function queryMB(title, artist) {
    const query = parseArtistTitle(title, artist);
    const result = { year: null, query, match: null, error: null };
    if (!query.title || !query.artist) { result.error = 'titre ou artiste vide'; return result; }
    try {
      result.match = await findSingle(query, title) || await findRecording(query, title);
      // Rien trouvé : peut-être le format inversé « Titre - Artiste » (« Bobépine - Plume Latraverse »)
      if (!result.match && query.alt) {
        const alt = await findSingle(query.alt, title) || await findRecording(query.alt, title);
        if (alt) { result.match = alt; result.query = query.alt; }
      }
      result.year = result.match?.year || null;
      console.log('[MB] année:', result.year ?? 'introuvable', result.match);
    } catch (e) {
      result.error = e.message || 'erreur réseau';
    }
    return result;
  }

  // Année MusicBrainz déjà mémorisée sur cet appareil (ou null)
  function getCachedYearMB(title, artist) {
    return getMbCache()[`${artist}|||${title}`] || null;
  }

  // Version utilisée en jeu : cache d'abord, puis MusicBrainz
  async function lookupYearMB(title, artist) {
    const cached = getCachedYearMB(title, artist);
    if (cached) return cached;

    const { year } = await queryMB(title, artist);
    if (year) {
      const cache = getMbCache();
      cache[`${artist}|||${title}`] = year;
      saveMbCache(cache);
    }
    return year;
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
          year: parseYear(sn.publishedAt), yearSource: 'upload',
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
              year: parseYear(sn.publishedAt), yearSource: 'upload',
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
  async function loadSongs({ apiKey, accessToken, useLiked, usePlaylists, playlistUrls, playlistPcts, minYear, onProgress, all = false }) {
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
            const result = await fetchPublicPlaylists(ids, apiKey, onProgress, maxYear, minYear, playlistPcts, all);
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
    songs = dedupe(songs).filter(s => all || (s.year && s.year >= yearMin && s.year <= maxYear));

    onProgress && onProgress(`${songs.length} chansons prêtes !`);
    return { songs: shuffle(songs), warnings: playlistWarnings };
  }

  // ── Une liste complète, dans l'ordre (synchronisation de la bibliothèque) ──
  // Renvoie { songs: [{id, title, artist, thumb, year (mise en ligne)}], warnings }
  async function fetchPlaylistSongs(playlistId, apiKey, onProgress) {
    if (isRestrictedPlaylist(playlistId)) {
      return { songs: [], warnings: ['Liste automatique YouTube Music (privée) : crée une liste manuelle publique ou non répertoriée.'] };
    }
    const maxYear = new Date().getFullYear();
    const { songs, warnings } = await fetchPublicPlaylists([playlistId], apiKey, onProgress, maxYear, 0, null, true);
    return { songs: dedupe(songs), warnings };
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

  return { loadSongs, fetchPlaylistSongs, resolveVideoId, lookupYearMB, queryMB, getCachedYearMB, fetchPlaylistName, startOAuth, getTokenFromHash };
})();
