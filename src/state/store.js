/**
 * Ultra-Lean Reactive Store for Pulsar Mobile
 * Replaces 5,000 lines of manual DOM element querying with reactive property binding.
 */

class Store {
  constructor() {
    this.state = {
      currentTrack: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      volume: 0.8,
      isMuted: false,
      playbackRate: 1.0,
      repeatMode: 'all', // 'off' | 'all' | 'one'
      isShuffle: false,
      activeTab: 'discover', // 'discover' | 'search' | 'library' | 'playlists'
      isNowPlayingOpen: false,
      activeSheet: null, // 'eq' | 'queue' | 'lyrics' | 'playlist-picker' | 'info'
      nowPlayingTab: 'up-next', // 'up-next' | 'lyrics' | 'related'
      queue: [],
      queueIndex: -1,
      shuffleOrder: [],
      favorites: new Set(),
      playlists: [],
      libraryTracks: [],
      trendingTracks: [],
      searchQuery: '',
      searchResults: [],
      isSearching: false,
      isOnline: navigator.onLine,
      eqPreset: 'flat',
      eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      isWidenerActive: false,
      visualizerMode: 'bars' // 'bars' | 'wave' | 'off'
    };

    this.listeners = new Map();
  }

  get(key) {
    return this.state[key];
  }

  set(key, value) {
    if (this.state[key] === value) return;
    this.state[key] = value;
    this._notify(key, value);
  }

  update(patch) {
    for (const [key, val] of Object.entries(patch)) {
      this.set(key, val);
    }
  }

  subscribe(key, callback) {
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key).add(callback);
    // Emit initial value
    callback(this.state[key]);
    return () => this.listeners.get(key)?.delete(callback);
  }

  _notify(key, value) {
    const keyListeners = this.listeners.get(key);
    if (keyListeners) {
      keyListeners.forEach((cb) => cb(value, this.state));
    }
    const globalListeners = this.listeners.get('*');
    if (globalListeners) {
      globalListeners.forEach((cb) => cb(key, value, this.state));
    }
  }
}

export const store = new Store();

