/**
 * High-Efficiency Offline IndexedDB Database for Pulsar Mobile
 * Stores local songs, audio blobs, playlists, settings, and favorites.
 */

const DB_NAME = 'PulsarMobileDB';
const DB_VERSION = 1;

class DatabaseManager {
  constructor() {
    this.db = null;
    this._initPromise = null;
  }

  async init() {
    if (this.db) return this.db;
    if (this._initPromise) return this._initPromise;

    this._initPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('tracks')) {
          const tStore = db.createObjectStore('tracks', { keyPath: 'id' });
          tStore.createIndex('title', 'title', { unique: false });
          tStore.createIndex('artist', 'artist', { unique: false });
          tStore.createIndex('dateAdded', 'dateAdded', { unique: false });
        }
        if (!db.objectStoreNames.contains('audioBlobs')) {
          db.createObjectStore('audioBlobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('playlists')) {
          db.createObjectStore('playlists', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('favorites')) {
          db.createObjectStore('favorites', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('history')) {
          const hStore = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
          hStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };

      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };

      request.onerror = (e) => reject(e.target.error);
    });

    return this._initPromise;
  }

  async _tx(storeName, mode, fn) {
    const db = await this.init();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      if (req) {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } else {
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      }
    });
  }

  // Tracks
  saveTrack(track) {
    return this._tx('tracks', 'readwrite', (s) => s.put(track));
  }

  getAllTracks() {
    return this._tx('tracks', 'readonly', (s) => s.getAll());
  }

  deleteTrack(id) {
    return Promise.all([
      this._tx('tracks', 'readwrite', (s) => s.delete(id)),
      this._tx('audioBlobs', 'readwrite', (s) => s.delete(id))
    ]);
  }

  // Audio Blobs
  saveAudioBlob(id, blob) {
    return this._tx('audioBlobs', 'readwrite', (s) => s.put({ id, blob, size: blob.size }));
  }

  async getAudioBlob(id) {
    const record = await this._tx('audioBlobs', 'readonly', (s) => s.get(id));
    return record ? record.blob : null;
  }

  // Playlists
  savePlaylist(playlist) {
    return this._tx('playlists', 'readwrite', (s) => s.put(playlist));
  }

  getAllPlaylists() {
    return this._tx('playlists', 'readonly', (s) => s.getAll());
  }

  deletePlaylist(id) {
    return this._tx('playlists', 'readwrite', (s) => s.delete(id));
  }

  // Favorites
  async toggleFavorite(id) {
    const exists = await this._tx('favorites', 'readonly', (s) => s.get(id));
    if (exists) {
      await this._tx('favorites', 'readwrite', (s) => s.delete(id));
      return false;
    } else {
      await this._tx('favorites', 'readwrite', (s) => s.put({ id, timestamp: Date.now() }));
      return true;
    }
  }

  async getFavoritesSet() {
    const all = await this._tx('favorites', 'readonly', (s) => s.getAll());
    return new Set(all.map((item) => item.id));
  }

  // Settings
  async getSetting(key, defaultValue = null) {
    const rec = await this._tx('settings', 'readonly', (s) => s.get(key));
    return rec ? rec.value : defaultValue;
  }

  setSetting(key, value) {
    return this._tx('settings', 'readwrite', (s) => s.put({ key, value }));
  }
}

export const db = new DatabaseManager();

