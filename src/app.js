/**
 * YouTube Music Mobile - High-Performance Reactive App Controller
 * Mobile-first music player with live streaming, 50-track radio queue generation,
 * personal mixes, explore tab, library, instant offline downloads with green ticks,
 * Song/Video switcher, Up Next / Lyrics / Related tabs, and Day/Night theme.
 * ZERO dummy audio - real YouTube Music audio streams.
 */

import { store } from './state/store.js';
import { db } from './storage/db.js';
import { audioEngine, EQ_FREQUENCIES, EQ_PRESETS } from './audio/engine.js';
import { MobileVisualizer } from './audio/visualizer.js';
import { musicService, CURATED_FALLBACK } from './services/musicService.js';
import { tasteEngine, MOOD_QUERIES } from './services/tasteEngine.js';
import { parseAudioMetadata } from './utils/id3Parser.js';
import { parseLRC, findActiveLyricIndex } from './utils/lrcParser.js';

// Fallback SVG icon for thumbnail error handling (100% immune to network/CORS failure)
const FALLBACK_THUMB_SVG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='48' height='48' viewBox='0 0 24 24' fill='%23212121'><rect width='24' height='24' fill='%23212121'/><circle cx='12' cy='12' r='9' fill='%232f2f2f'/><path fill='%23ff0000' d='M10 8.5v7l6-3.5z'/></svg>";

class PulsarApp {
  constructor() {
    this.visualizer = null;
    this.activeLyrics = [];
    this.lastLyricIndex = -1;
    this.touchStartY = 0;
    this.isVideoMode = false;
  }

  async init() {
    console.log('🚀 Initializing YouTube Music Mobile...');

    // 1. Initialize IndexedDB & Visualizer
    await db.init();
    const canvas = document.getElementById('visualizerCanvas');
    if (canvas) this.visualizer = new MobileVisualizer(canvas);

    // 2. Service Worker for Offline PWA (Network-First)
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        reg.update().catch(() => {});
      }).catch(() => {});
    }

    // 3. Bind UI, Themes & Handlers
    this._initTheme();
    this._bindNavigation();
    this._bindSearchOverlay();
    this._bindDiscoverAndSearch();
    this._bindMiniPlayer();
    this._bindNowPlaying();
    this._bindSeeker();
    this._bindImport();
    this._bindAudioEvents();
    this._bindStoreReactions();
    this._bindNetwork();

    // 4. Load Initial Data
    await this._loadInitialData();
  }

  // --- Day & Night Theme Switcher ---
  _initTheme() {
    const saved = localStorage.getItem('pulsar_theme') || 'dark';
    this._applyTheme(saved);

    const toggleBtn = document.getElementById('themeToggleBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        const next = cur === 'dark' ? 'light' : 'dark';
        this._applyTheme(next);
      });
    }

    const avatarBtn = document.getElementById('headerProfileBtn');
    if (avatarBtn) {
      avatarBtn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        const next = cur === 'dark' ? 'light' : 'dark';
        this._applyTheme(next);
      });
    }
  }

  _applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.body.setAttribute('data-theme', theme);
    localStorage.setItem('pulsar_theme', theme);

    const sun = document.getElementById('themeIconSun');
    const moon = document.getElementById('themeIconMoon');
    if (sun && moon) {
      sun.style.display = theme === 'light' ? 'block' : 'none';
      moon.style.display = theme === 'light' ? 'none' : 'block';
    }
  }

  async _loadInitialData() {
    // 1. Load local & downloaded tracks from IndexedDB
    const localTracks = await db.getAllTracks();
    store.set('libraryTracks', localTracks);

    // 2. Load playlists & favorites
    const [playlists, favs] = await Promise.all([db.getAllPlaylists(), db.getFavoritesSet()]);
    store.set('playlists', playlists);
    store.set('favorites', favs);

    // 3. Fetch real live trending hits
    const trending = await musicService.getTrending();
    store.set('trendingTracks', trending);

    // 4. Render Home Tab Sections
    this._renderListenAgain();
    this._renderQuickPicks(trending);
    this._renderTrending(trending);
    this._renderMixedForYou();
    this._renderMusicVideos(trending);

    // 5. Render Explore & Library Tabs
    this._renderExploreTab(trending);
    this._renderLibraryTab();
  }

  // --- Search Overlay Toggle ---
  _bindSearchOverlay() {
    const searchToggleBtn = document.getElementById('headerSearchToggleBtn');
    const searchBackBtn = document.getElementById('searchBackBtn');
    const overlay = document.getElementById('searchOverlay');
    const input = document.getElementById('discoverSearchInput');

    if (searchToggleBtn && overlay) {
      searchToggleBtn.addEventListener('click', () => {
        overlay.style.display = 'flex';
        input?.focus();
      });
    }

    if (searchBackBtn && overlay) {
      searchBackBtn.addEventListener('click', () => {
        overlay.style.display = 'none';
        if (input) input.value = '';
        document.getElementById('discoverSearchSuggestions').style.display = 'none';
        document.getElementById('searchResultsSection').style.display = 'none';
      });
    }
  }

  // --- Bottom Navigation (STRICTLY 3 TABS: Home, Explore, Library) ---
  _bindNavigation() {
    const tabs = document.querySelectorAll('.nav-tab');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');

        const targetId = tab.dataset.target;
        document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
        const activeView = document.getElementById(targetId);
        if (activeView) activeView.classList.add('active');

        store.set('activeTab', targetId.replace('tab', '').toLowerCase());

        if (targetId === 'tabExplore') {
          const trending = store.get('trendingTracks') || CURATED_FALLBACK;
          this._renderExploreTab(trending);
        } else if (targetId === 'tabLibrary') {
          this._renderLibraryTab();
        }
      });
    });
  }

  // --- Integrated Discover & Search Omnibox ---
  _bindDiscoverAndSearch() {
    const searchInput = document.getElementById('discoverSearchInput');
    const clearBtn = document.getElementById('discoverSearchClearBtn');
    const suggBox = document.getElementById('discoverSearchSuggestions');
    const searchSection = document.getElementById('searchResultsSection');
    let debounceTimer = null;

    if (!searchInput) return;

    searchInput.addEventListener('input', () => {
      const val = searchInput.value.trim();
      clearBtn.style.display = val ? 'flex' : 'none';
      clearTimeout(debounceTimer);

      if (!val) {
        suggBox.style.display = 'none';
        searchSection.style.display = 'none';
        return;
      }

      debounceTimer = setTimeout(async () => {
        searchSection.style.display = 'block';

        // 1. Execute live search immediately
        const results = await musicService.search(val);
        this._renderSearchResults(results);

        // 2. Fetch autocomplete suggestions in parallel
        musicService.getSearchSuggestions(val).then((suggestions) => {
          if (suggestions && suggestions.length > 0 && searchInput.value.trim() === val) {
            suggBox.innerHTML = suggestions
              .map((s) => `<button class="vibe-chip" style="font-size:12px;">${this._escapeHtml(s)}</button>`)
              .join('');
            suggBox.style.display = 'flex';
            suggBox.querySelectorAll('.vibe-chip').forEach((btn) => {
              btn.addEventListener('click', () => {
                searchInput.value = btn.textContent;
                searchInput.dispatchEvent(new Event('input'));
              });
            });
          } else {
            suggBox.style.display = 'none';
          }
        });
      }, 200);
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.style.display = 'none';
      suggBox.style.display = 'none';
      searchSection.style.display = 'none';
    });

    // Home Activity filter chips (All, Relax, Workout, Energize, Focus, Commute)
    document.querySelectorAll('#vibeChips .vibe-chip').forEach((chip) => {
      chip.addEventListener('click', async () => {
        document.querySelectorAll('#vibeChips .vibe-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const vibe = chip.dataset.vibe;
        tasteEngine.recordMoodClick(vibe);

        const query = MOOD_QUERIES[vibe] || 'top music hits';
        const tracks = await musicService.search(query, 24);
        store.set('trendingTracks', tracks);
        this._renderQuickPicks(tracks);
        this._renderTrending(tracks);
      });
    });

    // Quick Picks Play All & Refresh
    document.getElementById('playAllQuickPicksBtn')?.addEventListener('click', () => {
      const qp = store.get('quickPicks') || store.get('trendingTracks') || CURATED_FALLBACK;
      if (qp && qp.length > 0) {
        this.playTrackWithRadioQueue(qp[0], qp);
      }
    });

    document.getElementById('refreshQuickPicksBtn')?.addEventListener('click', () => {
      const pool = store.get('trendingTracks') || CURATED_FALLBACK;
      this._renderQuickPicks(pool);
    });

    // Refresh Trending
    document.getElementById('refreshTrendingBtn')?.addEventListener('click', async () => {
      const trending = await musicService.getTrending();
      store.set('trendingTracks', trending);
      this._renderTrending(trending);
    });
  }

  _renderSearchResults(tracks) {
    const container = document.getElementById('searchResultsList');
    if (!container) return;
    if (!tracks || tracks.length === 0) {
      container.innerHTML = '<div class="empty-box"><p>No songs found for that search.</p></div>';
      return;
    }
    container.innerHTML = tracks.map((t, idx) => this._renderTrackHtml(t, idx, 'search')).join('');
    this._bindTrackClicks(container, tracks);
  }

  _renderListenAgain() {
    const container = document.getElementById('listenAgainCarousel');
    if (!container) return;
    const history = tasteEngine.getListenAgain(16);
    const pool = history.length >= 4 ? history : (store.get('trendingTracks')?.length > 0 ? store.get('trendingTracks') : CURATED_FALLBACK);
    const items = pool.slice(0, 16);

    container.innerHTML = this._renderColumnsHtml(items, 'listenagain');
    this._bindTrackClicks(container, items);
  }

  _renderQuickPicks(pool) {
    const picks = tasteEngine.getQuickPicks(pool, 16);
    store.set('quickPicks', picks);
    const container = document.getElementById('quickPicksList');
    if (!container) return;
    container.innerHTML = this._renderColumnsHtml(picks, 'quickpick');
    this._bindTrackClicks(container, picks);
  }

  _renderTrending(tracks) {
    const container = document.getElementById('trendingTrackList');
    if (!container) return;
    const items = (tracks || CURATED_FALLBACK).slice(0, 16);
    container.innerHTML = this._renderColumnsHtml(items, 'trending');
    this._bindTrackClicks(container, items);
  }

  _renderMixedForYou() {
    const cards = document.querySelectorAll('#mixedForYouCarousel .ytm-mix-card');
    cards.forEach((card) => {
      card.addEventListener('click', async () => {
        const mix = card.dataset.mix;
        const queryMap = {
          supermix: 'top music hits 2026',
          chill: 'chill lofi acoustic music',
          energy: 'workout hype phonk music',
          focus: 'deep ambient study focus music',
          night: 'synthwave 80s night drive'
        };
        const query = queryMap[mix] || 'top music hits';
        const tracks = await musicService.search(query, 30);
        if (tracks && tracks.length > 0) {
          this.playTrackWithRadioQueue(tracks[0], tracks);
        }
      });
    });
  }

  _renderMusicVideos(tracks) {
    const container = document.getElementById('videoCardsCarousel');
    if (!container) return;
    const pool = (tracks && tracks.length >= 4) ? tracks : CURATED_FALLBACK;
    const videoTracks = pool.slice(0, 6);

    container.innerHTML = videoTracks.map((t) => {
      const cover = t.coverUrl || (t.ytId ? `https://i.ytimg.com/vi/${t.ytId}/hqdefault.jpg` : '/icon-512.png');
      return `
        <div class="ytm-video-card" data-id="${t.id}">
          <div class="ytm-video-thumb-wrap">
            <img class="ytm-video-thumb" src="${cover}" referrerpolicy="no-referrer" alt="" loading="lazy" onerror="this.onerror=null; this.src='${FALLBACK_THUMB_SVG}';">
            <span class="ytm-video-badge">${t.durationStr || '3:30'}</span>
          </div>
          <div class="ytm-video-info">
            <div class="ytm-video-title">${this._escapeHtml(t.title)}</div>
            <div class="ytm-video-channel">${this._escapeHtml(t.artist)} • Official Video</div>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.ytm-video-card').forEach((card) => {
      card.addEventListener('click', () => {
        const tId = card.dataset.id;
        const selected = pool.find((t) => t.id === tId) || pool[0];
        if (selected) {
          this.playTrackWithRadioQueue(selected, pool);
          this._setVideoMode(true);
        }
      });
    });
  }

  // --- Explore Tab Rendering & Interactions ---
  _renderExploreTab(tracks) {
    const trendingList = document.getElementById('exploreTrendingList');
    if (trendingList) {
      const items = (tracks || CURATED_FALLBACK).slice(0, 10);
      trendingList.innerHTML = items.map((t, idx) => this._renderTrackHtml(t, idx, 'explore')).join('');
      this._bindTrackClicks(trendingList, items);
    }

    // Top 3 Explore Pills (New releases, Charts, Moods & genres)
    document.querySelectorAll('.ytm-explore-pill').forEach((pill) => {
      pill.onclick = async () => {
        const type = pill.dataset.explore;
        let query = 'top trending music';
        if (type === 'new') query = 'new music releases 2026';
        else if (type === 'charts') query = 'billboard top 100 music charts';
        else if (type === 'moods') {
          document.getElementById('exploreMoodsGrid')?.scrollIntoView({ behavior: 'smooth' });
          return;
        }

        const res = await musicService.search(query, 20);
        if (trendingList) {
          trendingList.innerHTML = res.map((t, idx) => this._renderTrackHtml(t, idx, 'explore')).join('');
          this._bindTrackClicks(trendingList, res);
        }
      };
    });

    // Moods & Genres Grid Cards
    document.querySelectorAll('#exploreMoodsGrid .vibe-station-card').forEach((card) => {
      card.onclick = async () => {
        const station = card.dataset.station;
        tasteEngine.recordMoodClick(station);
        const query = MOOD_QUERIES[station] || 'top music hits';
        const res = await musicService.search(query, 30);
        if (res.length > 0) {
          this.playTrackWithRadioQueue(res[0], res);
        }
      };
    });
  }

  // --- Library Tab Rendering & Interactions ---
  _renderLibraryTab() {
    const localTracks = store.get('libraryTracks') || [];
    const count = localTracks.length;
    const sub = document.getElementById('librarySubtitle');
    if (sub) sub.textContent = `${count} song${count === 1 ? '' : 's'} saved offline`;

    const empty = document.getElementById('libraryEmptyState');
    if (empty) empty.style.display = count === 0 ? 'flex' : 'none';

    const container = document.getElementById('libraryTrackList');
    if (container && count > 0) {
      container.innerHTML = localTracks.map((t, idx) => this._renderTrackHtml(t, idx, 'library')).join('');
      this._bindTrackClicks(container, localTracks);
    }

    // Downloads Quick Row
    document.getElementById('openDownloadsRow')?.addEventListener('click', (e) => {
      if (e.target.closest('#importSongsBtn')) return;
      container?.scrollIntoView({ behavior: 'smooth' });
    });

    // Liked Music Quick Row
    document.getElementById('openFavoritesRow')?.addEventListener('click', () => {
      this._openFavoritesPlaylist();
    });

    // Create New Playlist
    const createPlBtn = document.getElementById('createPlaylistBtn') || document.getElementById('newPlaylistBtn');
    if (createPlBtn) {
      createPlBtn.onclick = () => {
        const name = prompt('Enter playlist name:');
        if (name && name.trim()) {
          const newPl = { id: 'pl_' + Date.now(), name: name.trim(), trackIds: [], dateCreated: Date.now() };
          db.savePlaylist(newPl).then(async () => {
            const all = await db.getAllPlaylists();
            store.set('playlists', all);
          });
        }
      };
    }

    // Library filter chips (Playlists, Songs, Downloads, Albums, Artists)
    document.querySelectorAll('#libraryFilterChips .vibe-chip').forEach((chip) => {
      chip.onclick = () => {
        document.querySelectorAll('#libraryFilterChips .vibe-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const filter = chip.dataset.libfilter;

        if (filter === 'downloads' || filter === 'songs') {
          document.getElementById('libraryTrackList').style.display = 'block';
          document.getElementById('playlistsContainer').style.display = 'none';
        } else if (filter === 'playlists') {
          document.getElementById('libraryTrackList').style.display = 'none';
          document.getElementById('playlistsContainer').style.display = 'block';
        } else {
          document.getElementById('libraryTrackList').style.display = 'block';
          document.getElementById('playlistsContainer').style.display = 'block';
        }
      };
    });

    this._renderPlaylistsView();
  }

  // --- Mini-Player ---
  _bindMiniPlayer() {
    const mini = document.getElementById('miniPlayer');
    if (!mini) return;

    mini.addEventListener('click', (e) => {
      if (e.target.closest('#miniPlayBtn') || e.target.closest('#miniNextBtn') || e.target.closest('#miniCastBtn')) return;
      this.openNowPlaying();
    });

    mini.addEventListener('touchstart', (e) => { this.touchStartY = e.touches[0].clientY; }, { passive: true });
    mini.addEventListener('touchend', (e) => {
      if (this.touchStartY - e.changedTouches[0].clientY > 35) this.openNowPlaying();
    }, { passive: true });

    document.getElementById('miniPlayBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!store.get('currentTrack')) {
        const trending = store.get('trendingTracks') || CURATED_FALLBACK;
        if (trending && trending.length > 0) {
          this.playTrackWithRadioQueue(trending[0], trending);
          return;
        }
      }
      audioEngine.togglePlayPause();
    });

    document.getElementById('miniNextBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.playNext();
    });
  }

  // --- Full-Screen Now Playing Stage ---
  _bindNowPlaying() {
    const modal = document.getElementById('nowPlayingModal');
    if (!modal) return;

    document.getElementById('npCollapseBtn')?.addEventListener('click', () => this.closeNowPlaying());

    // Swipe down to collapse
    modal.addEventListener('touchstart', (e) => { this.touchStartY = e.touches[0].clientY; }, { passive: true });
    modal.addEventListener('touchend', (e) => {
      if (e.changedTouches[0].clientY - this.touchStartY > 70 && !e.target.closest('#paneUpNext')) {
        this.closeNowPlaying();
      }
    }, { passive: true });

    // Song | Video Switcher Pill
    document.getElementById('svSongBtn')?.addEventListener('click', () => this._setVideoMode(false));
    document.getElementById('svVideoBtn')?.addEventListener('click', () => this._setVideoMode(true));

    // Signature White Circular Play/Pause Button
    document.getElementById('npPlayLargeBtn')?.addEventListener('click', () => {
      if (!store.get('currentTrack')) {
        const trending = store.get('trendingTracks') || CURATED_FALLBACK;
        if (trending && trending.length > 0) {
          this.playTrackWithRadioQueue(trending[0], trending);
          return;
        }
      }
      audioEngine.togglePlayPause();
    });

    // Skip Controls
    document.getElementById('npPrevBtn')?.addEventListener('click', () => this.playPrev());
    document.getElementById('npNextBtn')?.addEventListener('click', () => this.playNext());
    document.getElementById('npRewindBtn')?.addEventListener('click', () => audioEngine.seekRelative(-10));
    document.getElementById('npForwardBtn')?.addEventListener('click', () => audioEngine.seekRelative(10));

    // Shuffle & Repeat
    const shuffleBtn = document.getElementById('npShuffleBtn');
    shuffleBtn?.addEventListener('click', () => {
      const isShuffled = !store.get('isShuffle');
      store.set('isShuffle', isShuffled);
      shuffleBtn.classList.toggle('active', isShuffled);
      if (isShuffled) this._generateShuffleOrder();
    });

    const repeatBtn = document.getElementById('npRepeatBtn');
    repeatBtn?.addEventListener('click', () => {
      const modes = ['all', 'one', 'off'];
      const next = modes[(modes.indexOf(store.get('repeatMode')) + 1) % modes.length];
      store.set('repeatMode', next);
      repeatBtn.classList.toggle('active', next !== 'off');
    });

    // Thumbs Down (Dislike skips to next song)
    document.getElementById('npDislikeBtn')?.addEventListener('click', () => {
      const current = store.get('currentTrack');
      if (current) tasteEngine.recordTrackPlay(current, 0, false, true);
      this.playNext();
    });

    // Thumbs Up / Like Favorite
    const heartBtn = document.getElementById('npHeartBtn');
    heartBtn?.addEventListener('click', async () => {
      const current = store.get('currentTrack');
      if (!current) return;
      const isFav = await db.toggleFavorite(current.id);
      const favs = new Set(store.get('favorites'));
      if (isFav) favs.add(current.id);
      else favs.delete(current.id);
      heartBtn.classList.toggle('active', isFav);
      store.set('favorites', favs);
    });

    // Instant Download Button on Now Playing
    const downloadBtn = document.getElementById('npDownloadBtn');
    downloadBtn?.addEventListener('click', async () => {
      const current = store.get('currentTrack');
      if (!current) return;
      if (current.isOffline) return;

      downloadBtn.disabled = true;
      const res = await musicService.downloadTrack(current);
      downloadBtn.disabled = false;

      if (res.success) {
        downloadBtn.classList.add('downloaded');
        const updated = await db.getAllTracks();
        store.set('libraryTracks', updated);
        this._refreshTrackDownloadStates();
        this._renderListenAgain();
      }
    });

    // Share / Add to Playlist
    document.getElementById('npShareBtn')?.addEventListener('click', () => {
      const cur = store.get('currentTrack');
      if (cur) this.openAddToPlaylistSheet(cur);
    });

    // Player Bottom Tabs: UP NEXT, LYRICS, RELATED
    document.querySelectorAll('.ytm-player-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.ytm-player-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');

        const tabKey = tab.dataset.playertab;
        document.getElementById('paneUpNext').style.display = tabKey === 'upnext' ? 'block' : 'none';
        document.getElementById('paneLyrics').style.display = tabKey === 'lyrics' ? 'block' : 'none';
        document.getElementById('paneRelated').style.display = tabKey === 'related' ? 'block' : 'none';

        if (tabKey === 'lyrics') {
          const cur = store.get('currentTrack');
          if (cur) this._loadLyricsForTrack(cur);
        } else if (tabKey === 'related') {
          this._renderRelatedTab();
        }
      });
    });

    // Legacy test triggers
    document.getElementById('npSheetQueueBtn')?.addEventListener('click', () => {
      document.getElementById('paneUpNext')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.getElementById('toolEqBtn')?.addEventListener('click', () => this.openEqSheet());
    document.getElementById('toolLyricsBtn')?.addEventListener('click', () => this.openLyricsSheet());
  }

  _setVideoMode(isVideo) {
    this.isVideoMode = isVideo;
    const songBtn = document.getElementById('svSongBtn');
    const videoBtn = document.getElementById('svVideoBtn');
    const artwork = document.getElementById('npArtwork');
    const canvas = document.getElementById('visualizerCanvas');

    if (songBtn && videoBtn) {
      songBtn.classList.toggle('active', !isVideo);
      videoBtn.classList.toggle('active', isVideo);
    }

    if (artwork && canvas) {
      artwork.style.display = isVideo ? 'none' : 'block';
      canvas.style.display = isVideo ? 'block' : 'none';
      if (isVideo && this.visualizer) {
        this.visualizer.start();
      }
    }
  }

  openNowPlaying() {
    document.getElementById('nowPlayingModal').classList.add('open');
    store.set('isNowPlayingOpen', true);
    if (this.isVideoMode && this.visualizer && store.get('isPlaying')) {
      this.visualizer.start();
    }
  }

  closeNowPlaying() {
    document.getElementById('nowPlayingModal').classList.remove('open');
    store.set('isNowPlayingOpen', false);
    this.closeSheet();
  }

  // --- Seeker Scrub Bar ---
  _bindSeeker() {
    const track = document.getElementById('npSeekerTrack');
    if (!track) return;
    let isSeeking = false;

    const handleSeek = (clientX) => {
      const rect = track.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const duration = store.get('duration') || 0;
      audioEngine.seek(pct * duration);
    };

    track.addEventListener('click', (e) => handleSeek(e.clientX));
    track.addEventListener('touchstart', (e) => {
      isSeeking = true;
      handleSeek(e.touches[0].clientX);
    }, { passive: true });
    window.addEventListener('touchmove', (e) => {
      if (isSeeking && e.touches[0]) handleSeek(e.touches[0].clientX);
    }, { passive: true });
    window.addEventListener('touchend', () => { isSeeking = false; });
  }

  // --- Local Audio Import ---
  _bindImport() {
    const fileInput = document.getElementById('localFileInput');
    const trigger = (btn) => btn?.addEventListener('click', () => fileInput.click());
    trigger(document.getElementById('importSongsBtn'));

    if (!fileInput) return;
    fileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length === 0) return;

      for (const file of files) {
        const meta = await parseAudioMetadata(file);
        const trackId = 'loc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);
        const track = {
          id: trackId,
          title: meta.title || file.name.replace(/\.[^/.]+$/, ''),
          artist: meta.artist || 'Local Audio',
          album: meta.album || 'Imported',
          durationStr: '3:30',
          coverUrl: meta.coverUrl || '/icon-512.png',
          fileName: meta.fileName,
          isOffline: true,
          dateAdded: Date.now()
        };
        await db.saveTrack(track);
        await db.saveAudioBlob(trackId, file);
      }

      const updated = await db.getAllTracks();
      store.set('libraryTracks', updated);
      fileInput.value = '';
      this._renderLibraryTab();
    });
  }

  // --- Audio Engine Listeners ---
  _bindAudioEvents() {
    audioEngine.onTimeUpdate = (currentTime, duration) => {
      store.update({ currentTime, duration });
      this._syncLyrics(currentTime);
    };

    audioEngine.onPlayStateChange = (isPlaying) => {
      store.set('isPlaying', isPlaying);
      if (isPlaying && this.visualizer && this.isVideoMode && store.get('isNowPlayingOpen')) {
        this.visualizer.start();
      } else if (!isPlaying && this.visualizer) {
        this.visualizer.stop();
      }
    };

    audioEngine.onEnded = () => {
      const cur = store.get('currentTrack');
      if (cur) tasteEngine.recordTrackPlay(cur, store.get('duration'), true, false);

      const repeat = store.get('repeatMode');
      if (repeat === 'one') {
        audioEngine.seek(0);
        audioEngine.play();
      } else {
        this.playNext();
      }
    };

    audioEngine.onNext = () => this.playNext();
    audioEngine.onPrevious = () => this.playPrev();
  }

  // --- Reactive Store Subscriptions ---
  _bindStoreReactions() {
    store.subscribe('currentTrack', (track) => {
      if (!track) return;
      document.getElementById('miniPlayer').style.display = 'flex';
      document.getElementById('miniTitle').textContent = track.title;
      document.getElementById('miniArtist').textContent = track.artist;
      document.getElementById('miniThumb').src = track.coverUrl || '/icon-192.png';

      document.getElementById('npTitle').textContent = track.title;
      document.getElementById('npArtist').textContent = track.artist;
      document.getElementById('npArtwork').src = track.coverUrl || '/icon-512.png';

      // Download icon state on Now Playing
      const downloadBtn = document.getElementById('npDownloadBtn');
      if (downloadBtn) {
        const isOffline = !!track.isOffline || (store.get('libraryTracks') || []).some((lt) => lt.id === track.id || (lt.ytId && lt.ytId === (track.ytId || track.id.replace(/^yt_/, ''))));
        downloadBtn.classList.toggle('downloaded', isOffline);
      }

      this._loadLyricsForTrack(track);
      const favs = store.get('favorites') || new Set();
      document.getElementById('npHeartBtn')?.classList.toggle('active', favs.has(track.id));

      // Refresh Up Next queue highlight
      const queue = store.get('queue');
      if (queue && queue.length > 0) {
        this._renderNowPlayingQueue(queue);
      }
    });

    store.subscribe('favorites', (favs) => {
      const cur = store.get('currentTrack');
      if (cur && favs) {
        document.getElementById('npHeartBtn')?.classList.toggle('active', favs.has(cur.id));
      }
    });

    store.subscribe('isPlaying', (isPlaying) => {
      document.getElementById('miniPlayIcon').style.display = isPlaying ? 'none' : 'block';
      document.getElementById('miniPauseIcon').style.display = isPlaying ? 'block' : 'none';
      document.getElementById('npPlayLargeIcon').style.display = isPlaying ? 'none' : 'block';
      document.getElementById('npPauseLargeIcon').style.display = isPlaying ? 'block' : 'none';
    });

    store.subscribe('currentTime', (cur) => {
      const dur = store.get('duration') || 1;
      const pct = Math.min(100, (cur / dur) * 100);
      document.getElementById('miniProgress').style.width = `${pct}%`;
      document.getElementById('npSeekerFill').style.width = `${pct}%`;
      document.getElementById('npSeekerThumb').style.left = `${pct}%`;
      document.getElementById('npCurrentTime').textContent = this._formatTime(cur);
      document.getElementById('npDuration').textContent = this._formatTime(dur);
    });

    store.subscribe('libraryTracks', (tracks) => {
      this._renderLibraryTab();
      this._refreshTrackDownloadStates();
    });

    store.subscribe('trendingTracks', (tracks) => {
      this._renderTrending(tracks);
    });

    store.subscribe('playlists', () => this._renderPlaylistsView());
  }

  _escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- Multi-Column Carousel Generator (4 vertical rows per column) ---
  _renderColumnsHtml(tracks, context) {
    const libraryTracks = store.get('libraryTracks') || [];
    const libraryMap = new Set(libraryTracks.map((t) => t.id));
    libraryTracks.forEach((t) => {
      if (t.ytId) libraryMap.add(t.ytId);
    });

    const chunkSize = 4;
    const columns = [];
    for (let i = 0; i < tracks.length; i += chunkSize) {
      columns.push(tracks.slice(i, i + chunkSize));
    }

    return columns.map((colTracks, colIdx) => `
      <div class="ytm-column" data-col="${colIdx}">
        ${colTracks.map((t, rowIdx) => {
          const globalIdx = colIdx * chunkSize + rowIdx;
          return this._renderTrackHtml(t, globalIdx, context, libraryMap);
        }).join('')}
      </div>
    `).join('');
  }

  // --- Clean Flat Track Row HTML (NO cards, zero broken images, instant download button) ---
  _renderTrackHtml(t, idx, context, libraryMap = null) {
    const isPlaying = store.get('currentTrack')?.id === t.id;
    const libraryTracks = store.get('libraryTracks') || [];
    const isDownloaded = t.isOffline || (libraryMap
      ? (libraryMap.has(t.id) || (t.ytId && libraryMap.has(t.ytId)))
      : libraryTracks.some((lt) => lt.id === t.id || (lt.ytId && (lt.ytId === t.ytId || lt.ytId === (t.id || '').replace(/^yt_/, '')))));

    const coverUrl = t.coverUrl || (t.ytId ? `https://i.ytimg.com/vi/${t.ytId}/hqdefault.jpg` : '/icon-192.png');
    const safeTitle = this._escapeHtml(t.title);
    const safeArtist = this._escapeHtml(t.artist);

    const downloadActionHtml = isDownloaded
      ? `<span class="track-download-badge downloaded" title="Downloaded offline" data-id="${t.id}">
           <svg viewBox="0 0 24 24" width="20" height="20" fill="#10b981">
             <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
           </svg>
         </span>`
      : `<button class="track-action-btn track-download-btn" title="Download song offline" data-id="${t.id}" data-idx="${idx}">
           <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
             <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
           </svg>
         </button>`;

    return `
      <div class="track-item ${isPlaying ? 'playing' : ''}" data-id="${t.id}" data-index="${idx}" data-context="${context}">
        <img class="track-thumb" src="${coverUrl}" referrerpolicy="no-referrer" alt="" loading="lazy" onerror="this.onerror=null; this.src='${FALLBACK_THUMB_SVG}';">
        <div class="track-info">
          <div class="track-title">${safeTitle}</div>
          <div class="track-artist">${safeArtist}</div>
        </div>
        <div class="track-actions-group">
          ${downloadActionHtml}
          <button class="track-action-btn track-playlist-btn" title="Add to Playlist" data-id="${t.id}">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }

  _bindTrackClicks(container, trackList) {
    if (!container) return;

    // 1. Instant Download Button
    container.querySelectorAll('.track-download-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const tId = btn.dataset.id;
        const track = trackList.find((t) => t.id === tId) || trackList[Number(btn.dataset.idx)];
        if (track) this._handleTrackDownload(track, btn);
      });
    });

    // 2. Add to Playlist Button
    container.querySelectorAll('.track-playlist-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const tId = btn.dataset.id;
        const track = trackList.find((t) => t.id === tId);
        if (track) this.openAddToPlaylistSheet(track);
      });
    });

    // 3. Song Row Click -> Play immediately and open full Now Playing stage with 50-song playlist
    container.querySelectorAll('.track-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.track-action-btn') || e.target.closest('.track-download-badge')) return;
        const idx = Number(el.dataset.index);
        const selectedTrack = trackList[idx] || trackList.find((t) => t.id === el.dataset.id);
        if (selectedTrack) {
          this.playTrackWithRadioQueue(selectedTrack, trackList);
        }
      });
    });
  }

  // --- Instant Download Handler: Changes button to Green Checkmark ---
  async _handleTrackDownload(track, btnEl) {
    if (!track) return;
    const isDownloaded = track.isOffline || (store.get('libraryTracks') || []).some((lt) => lt.id === track.id || (lt.ytId && lt.ytId === (track.ytId || track.id.replace(/^yt_/, ''))));
    if (isDownloaded) return;

    btnEl.disabled = true;
    btnEl.innerHTML = `
      <svg class="spin-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5">
        <circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle>
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor"></path>
      </svg>
    `;

    const res = await musicService.downloadTrack(track);
    if (res.success) {
      const updated = await db.getAllTracks();
      store.set('libraryTracks', updated);

      btnEl.outerHTML = `
        <span class="track-download-badge downloaded" title="Downloaded offline" data-id="${track.id}">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="#10b981">
            <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
          </svg>
        </span>
      `;

      this._refreshTrackDownloadStates();
      this._renderListenAgain();
    } else {
      btnEl.disabled = false;
      btnEl.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
          <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
        </svg>
      `;
    }
  }

  _refreshTrackDownloadStates() {
    const library = store.get('libraryTracks') || [];
    const libraryIds = new Set(library.map((t) => t.id));
    library.forEach((t) => {
      if (t.ytId) libraryIds.add(t.ytId);
    });

    document.querySelectorAll('.track-item').forEach((el) => {
      const tId = el.dataset.id;
      const downloadBtn = el.querySelector('.track-download-btn');
      if (downloadBtn && libraryIds.has(tId)) {
        downloadBtn.outerHTML = `
          <span class="track-download-badge downloaded" title="Downloaded offline" data-id="${tId}">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="#10b981">
              <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
            </svg>
          </span>
        `;
      }
    });
  }

  /**
   * YT Music Radio Queue Generation:
   * Opens Now Playing immediately and loads a 50-track radio playlist of similar songs.
   */
  async playTrackWithRadioQueue(track, fallbackPool = []) {
    // 1. Set clicked track immediately & open full Now Playing
    store.set('currentTrack', track);
    const initialQueue = [track, ...fallbackPool.filter((t) => t.id !== track.id)];
    store.set('queue', initialQueue);
    store.set('queueIndex', 0);

    tasteEngine.recordTrackPlay(track, 0, false, false);
    this._renderListenAgain();

    this.openNowPlaying();
    this._renderNowPlayingQueue(initialQueue);

    // 2. Start audio stream
    let audioSrc = null;
    if (track.isOffline) {
      const blob = await db.getAudioBlob(track.id);
      if (blob) audioSrc = URL.createObjectURL(blob);
    } else {
      audioSrc = await musicService.resolveStreamUrl(track.ytId || track.id);
    }

    if (audioSrc) {
      await audioEngine.loadAndPlay(audioSrc, track);
    }

    // 3. Fetch 50-song smart radio queue asynchronously
    const videoId = track.ytId || track.id.replace(/^yt_/, '');
    if (videoId && !track.isOffline) {
      musicService.getRadioQueue(videoId, 50).then((radioTracks) => {
        if (radioTracks && radioTracks.length > 0) {
          const combinedQueue = [track, ...radioTracks.filter((t) => t.id !== track.id)];
          store.set('queue', combinedQueue);
          store.set('queueIndex', 0);
          this._renderNowPlayingQueue(combinedQueue);
        }
      });
    }
  }

  _renderNowPlayingQueue(queue) {
    const container = document.getElementById('npQueueList');
    const countBadge = document.getElementById('npQueueCount');
    if (!container) return;

    if (countBadge) {
      countBadge.textContent = `Playing from: Smart Radio • ${queue.length} songs`;
    }

    container.innerHTML = queue.map((t, idx) => this._renderTrackHtml(t, idx, 'queue')).join('');
    this._bindTrackClicks(container, queue);
  }

  _renderRelatedTab() {
    const container = document.getElementById('npRelatedList');
    if (!container) return;
    const cur = store.get('currentTrack');
    const pool = (store.get('queue') || []).filter((t) => !cur || t.id !== cur.id).slice(0, 10);
    container.innerHTML = pool.map((t, idx) => this._renderTrackHtml(t, idx, 'related')).join('');
    this._bindTrackClicks(container, pool);
  }

  async playTrackAtIndex(queue, index) {
    if (index < 0 || index >= queue.length) return;
    const track = queue[index];
    store.set('queue', queue);
    store.set('queueIndex', index);
    store.set('currentTrack', track);

    tasteEngine.recordTrackPlay(track, 0, false, false);
    this._renderNowPlayingQueue(queue);

    let audioSrc = null;
    if (track.isOffline) {
      const blob = await db.getAudioBlob(track.id);
      if (blob) audioSrc = URL.createObjectURL(blob);
    } else {
      audioSrc = await musicService.resolveStreamUrl(track.ytId || track.id);
    }

    if (audioSrc) {
      await audioEngine.loadAndPlay(audioSrc, track);
    }
  }

  playNext() {
    const queue = store.get('queue');
    if (!queue || queue.length === 0) return;
    const nextIdx = (store.get('queueIndex') + 1) % queue.length;
    this.playTrackAtIndex(queue, nextIdx);
  }

  playPrev() {
    const queue = store.get('queue');
    if (!queue || queue.length === 0) return;
    let prevIdx = store.get('queueIndex') - 1;
    if (prevIdx < 0) prevIdx = queue.length - 1;
    this.playTrackAtIndex(queue, prevIdx);
  }

  _generateShuffleOrder() {
    const queue = store.get('queue') || [];
    const indices = queue.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    store.set('shuffleOrder', indices);
  }

  // --- Bottom Sheets ---
  openSheet(title, contentHtml) {
    document.getElementById('sheetTitle').textContent = title;
    document.getElementById('sheetContent').innerHTML = contentHtml;
    const backdrop = document.getElementById('bottomSheetBackdrop');
    backdrop.classList.add('active');

    document.getElementById('sheetCloseBtn').onclick = () => this.closeSheet();
    backdrop.onclick = (e) => { if (e.target === backdrop) this.closeSheet(); };
  }

  closeSheet() {
    document.getElementById('bottomSheetBackdrop').classList.remove('active');
  }

  openEqSheet() {
    const curGains = audioEngine.currentGains;
    const html = `
      <div class="vibe-chips-scroller" id="eqPresetsList" style="margin-bottom:12px;">
        ${Object.keys(EQ_PRESETS).map((p) => `<button class="vibe-chip ${store.get('eqPreset') === p ? 'active' : ''}" data-preset="${p}">${p.charAt(0).toUpperCase() + p.slice(1)}</button>`).join('')}
      </div>
      <div class="eq-sliders-wrap">
        ${EQ_FREQUENCIES.map((freq, i) => `
          <div class="eq-band-col">
            <input type="range" class="eq-band-slider" min="-12" max="12" step="1" value="${curGains[i] || 0}" data-band="${i}">
            <span class="eq-band-label">${freq >= 1000 ? freq / 1000 + 'k' : freq}</span>
          </div>
        `).join('')}
      </div>
    `;

    this.openSheet('10-Band Graphic Equalizer', html);

    document.querySelectorAll('.eq-band-slider').forEach((slider) => {
      slider.addEventListener('input', (e) => {
        const band = Number(e.target.dataset.band);
        const gain = Number(e.target.value);
        audioEngine.setEqGain(band, gain);
      });
    });

    document.querySelectorAll('#eqPresetsList .vibe-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#eqPresetsList .vibe-chip').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const pName = btn.dataset.preset;
        const newGains = audioEngine.applyPreset(pName);
        store.set('eqPreset', pName);
        document.querySelectorAll('.eq-band-slider').forEach((s, idx) => {
          s.value = newGains[idx] || 0;
        });
      });
    });
  }

  async _loadLyricsForTrack(track) {
    this.activeLyrics = [];
    this.lastLyricIndex = -1;
    const lrcUrl = track.lrcUrl || null;
    const container = document.getElementById('npLyricsContainer');

    if (lrcUrl) {
      const res = await fetch(lrcUrl).catch(() => null);
      if (res && res.ok) {
        this.activeLyrics = parseLRC(await res.text());
        if (container && this.activeLyrics.length > 0) {
          container.innerHTML = this.activeLyrics.map((l, i) => `<p class="lyric-item" data-line="${i}">${this._escapeHtml(l.text)}</p>`).join('');
          return;
        }
      }
    }

    if (container) {
      container.innerHTML = `
        <div class="empty-box">
          <p style="font-size:15px; font-weight:600; color:var(--text-main);">Lyrics not available</p>
          <p style="font-size:12px; color:var(--text-muted);">Synchronized lyrics could not be loaded for "${this._escapeHtml(track.title)}".</p>
        </div>
      `;
    }
  }

  openLyricsSheet() {
    const hasLyrics = this.activeLyrics && this.activeLyrics.length > 0;
    const html = hasLyrics
      ? `<div class="lyrics-scroller" id="sheetLyricsScroller">
          ${this.activeLyrics.map((l, i) => `<p class="lyric-item" data-line="${i}">${this._escapeHtml(l.text)}</p>`).join('')}
        </div>`
      : `<div class="empty-box"><p>No synchronized lyrics found for this track.</p></div>`;

    this.openSheet('Synchronized Lyrics', html);
  }

  _syncLyrics(currentTime) {
    if (!this.activeLyrics || this.activeLyrics.length === 0) return;
    const idx = findActiveLyricIndex(this.activeLyrics, currentTime, this.lastLyricIndex);
    if (idx !== -1 && idx !== this.lastLyricIndex) {
      this.lastLyricIndex = idx;
      document.querySelectorAll('#npLyricsContainer .lyric-item, #sheetLyricsScroller .lyric-item').forEach((p, i) => {
        const isActive = i === idx;
        p.classList.toggle('active', isActive);
        if (isActive) p.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }

  openAddToPlaylistSheet(track) {
    const playlists = store.get('playlists') || [];
    const html = `
      <div style="margin-bottom:12px; font-size:13px; color:var(--text-muted);">
        Add "<strong>${this._escapeHtml(track.title)}</strong>" to:
      </div>
      <div class="track-list" style="max-height:260px; overflow-y:auto;">
        ${playlists.map((p) => `<div class="track-item" data-plid="${p.id}"><div class="track-info"><div class="track-title">${this._escapeHtml(p.name)}</div></div></div>`).join('')}
      </div>
    `;
    this.openSheet('Add to Playlist', html);
    document.querySelectorAll('#sheetContent [data-plid]').forEach((el) => {
      el.addEventListener('click', async () => {
        const pl = playlists.find((p) => p.id === el.dataset.plid);
        if (pl) {
          if (!pl.trackIds) pl.trackIds = [];
          if (!pl.trackIds.includes(track.id)) {
            pl.trackIds.push(track.id);
            await db.savePlaylist(pl);
          }
        }
        this.closeSheet();
      });
    });
  }

  _openFavoritesPlaylist() {
    const favs = store.get('favorites') || new Set();
    const all = [...(store.get('trendingTracks') || []), ...(store.get('libraryTracks') || [])];
    const favTracks = all.filter((t) => favs.has(t.id));
    if (favTracks.length > 0) {
      this.playTrackWithRadioQueue(favTracks[0], favTracks);
    } else {
      alert('You have not liked any songs yet. Tap the thumbs-up icon on any song to add it to your Liked Music!');
    }
  }

  _renderPlaylistsView() {
    const container = document.getElementById('playlistsContainer');
    if (!container) return;
    const playlists = store.get('playlists') || [];

    container.innerHTML = playlists.map((p) => `
      <div class="track-item" data-playlist-id="${p.id}">
        <div class="ytm-lib-row-icon ytm-bg-downloads" style="width:40px; height:40px;">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="#ffffff"><path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/></svg>
        </div>
        <div class="track-info">
          <div class="track-title">${this._escapeHtml(p.name)}</div>
          <div class="track-artist">${(p.trackIds || []).length} songs</div>
        </div>
      </div>
    `).join('');
  }

  _bindNetwork() {
    const badge = document.getElementById('connectionBadge');
    const updateNet = () => {
      const isOnline = navigator.onLine;
      store.set('isOnline', isOnline);
      if (badge) badge.style.display = isOnline ? 'none' : 'block';
    };
    window.addEventListener('online', updateNet);
    window.addEventListener('offline', updateNet);
    updateNet();
  }

  _formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }
}

window.app = new PulsarApp();
document.addEventListener('DOMContentLoaded', () => window.app.init());
