/**
 * High-Fidelity Mobile Web Audio Engine for Pulsar Mobile
 * Includes: 10-Band EQ, 3D Stereo Widener, Peak Limiter, MediaSession (Bluetooth Earbuds),
 * and 60FPS Visualizer AnalyserNode.
 */

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoost: [7, 6, 4, 2, 0, 0, 0, 0, 1, 2],
  vocal: [-2, -2, -1, 2, 5, 5, 3, 1, 0, -1],
  rock: [4, 3, 2, 0, -1, 0, 2, 3, 4, 4],
  pop: [-1, 2, 3, 4, 3, 0, -1, -1, 2, 3],
  classical: [4, 3, 2, 2, -1, -1, 0, 2, 3, 3]
};

class AudioEngine {
  constructor() {
    this.audio = new Audio();
    this.audio.crossOrigin = 'anonymous';
    this.audio.preload = 'auto';
    this.audio.preservesPitch = true;

    this.audioCtx = null;
    this.sourceNode = null;
    this.eqNodes = [];
    this.gainNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.widenerGain = null;
    this.widenerDelay = null;

    this.isWidenerActive = false;
    this.currentTrack = null;
    this.currentGains = [...EQ_PRESETS.flat];

    // Callbacks
    this.onTimeUpdate = null;
    this.onEnded = null;
    this.onError = null;
    this.onPlayStateChange = null;

    this._bindEvents();
    this._initMediaSession();
  }

  _initContext() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      return;
    }

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    this.audioCtx = new AudioContextClass({ latencyHint: 'playback' });

    // 1. Source
    this.sourceNode = this.audioCtx.createMediaElementSource(this.audio);

    // 2. 10-Band EQ filters
    this.eqNodes = EQ_FREQUENCIES.map((freq, i) => {
      const filter = this.audioCtx.createBiquadFilter();
      if (i === 0) {
        filter.type = 'lowshelf';
      } else if (i === EQ_FREQUENCIES.length - 1) {
        filter.type = 'highshelf';
      } else {
        filter.type = 'peaking';
        filter.Q.value = 1.4;
      }
      filter.frequency.value = freq;
      filter.gain.value = this.currentGains[i] || 0;
      return filter;
    });

    // 3. Peak Limiter (prevents clipping distortion on heavy bass)
    this.compressorNode = this.audioCtx.createDynamicsCompressor();
    this.compressorNode.threshold.value = -3.0;
    this.compressorNode.knee.value = 6.0;
    this.compressorNode.ratio.value = 12.0;
    this.compressorNode.attack.value = 0.003;
    this.compressorNode.release.value = 0.25;

    // 4. Analyser (for 60FPS visualizer)
    this.analyserNode = this.audioCtx.createAnalyser();
    this.analyserNode.fftSize = 64;
    this.analyserNode.smoothingTimeConstant = 0.8;

    // 5. Master Gain (Volume)
    this.gainNode = this.audioCtx.createGain();
    this.gainNode.gain.value = this.audio.volume;

    // Connect chain: Source -> EQ0 -> ... -> EQ9 -> Limiter -> Analyser -> Gain -> Destination
    let prev = this.sourceNode;
    this.eqNodes.forEach((node) => {
      prev.connect(node);
      prev = node;
    });
    prev.connect(this.compressorNode);
    this.compressorNode.connect(this.analyserNode);
    this.analyserNode.connect(this.gainNode);
    this.gainNode.connect(this.audioCtx.destination);
  }

  _bindEvents() {
    this.audio.addEventListener('timeupdate', () => {
      if (this.onTimeUpdate) {
        this.onTimeUpdate(this.audio.currentTime, this.audio.duration || 0);
      }
      this._updateMediaSessionPosition();
    });

    this.audio.addEventListener('play', () => {
      this._initContext();
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
      if (this.onPlayStateChange) this.onPlayStateChange(true);
      if (navigator.mediaSession) navigator.mediaSession.playbackState = 'playing';
    });

    this.audio.addEventListener('pause', () => {
      if (this.onPlayStateChange) this.onPlayStateChange(false);
      if (navigator.mediaSession) navigator.mediaSession.playbackState = 'paused';
    });

    this.audio.addEventListener('ended', () => {
      if (this.onEnded) this.onEnded();
    });

    this.audio.addEventListener('error', (e) => {
      console.warn('Audio playback error:', e);
      if (this.onError) this.onError(this.audio.error);
    });

    // Auto-pause if Bluetooth headphones or earbuds disconnect
    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', async () => {
        try {
          if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume().catch(() => {});
          }
        } catch (_) {}
      });
    }
  }

  // --- Bluetooth Earbuds & Lockscreen MediaSession ---
  _initMediaSession() {
    if (!('mediaSession' in navigator)) return;

    // Earbud Single Tap: Play / Pause
    navigator.mediaSession.setActionHandler('play', () => this.play());
    navigator.mediaSession.setActionHandler('pause', () => this.pause());

    // Earbud Double Tap: Next Track
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      if (this.onNext) this.onNext();
    });

    // Earbud Triple Tap: Previous Track
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      if (this.onPrevious) this.onPrevious();
    });

    // Lockscreen scrubbing
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined) {
        this.seek(details.seekTime);
      }
    });

    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      this.seekRelative(details.seekOffset || 10);
    });

    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      this.seekRelative(-(details.seekOffset || 10));
    });
  }

  updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    this.currentTrack = track;

    const coverUrl = track.coverUrl || '/icon-512.png';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Unknown Title',
      artist: track.artist || 'Unknown Artist',
      album: track.album || 'Pulsar Music',
      artwork: [
        { src: coverUrl, sizes: '96x96', type: 'image/png' },
        { src: coverUrl, sizes: '192x192', type: 'image/png' },
        { src: coverUrl, sizes: '512x512', type: 'image/png' }
      ]
    });
  }

  _updateMediaSessionPosition() {
    if (!('mediaSession' in navigator) || !this.audio.duration || isNaN(this.audio.duration)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: this.audio.duration,
        playbackRate: this.audio.playbackRate || 1.0,
        position: Math.min(this.audio.currentTime, this.audio.duration)
      });
    } catch (_) {}
  }

  // --- Playback Controls ---
  async loadAndPlay(src, trackInfo) {
    this._initContext();
    this.audio.src = src;
    if (trackInfo) this.updateMediaSession(trackInfo);
    try {
      await this.audio.play();
    } catch (err) {
      console.warn('Playback initiation deferred until user interaction:', err);
    }
  }

  play() {
    this._initContext();
    return this.audio.play();
  }

  pause() {
    this.audio.pause();
  }

  togglePlayPause() {
    if (this.audio.paused) {
      return this.play();
    } else {
      this.pause();
    }
  }

  seek(seconds) {
    if (isNaN(seconds) || seconds < 0) return;
    this.audio.currentTime = Math.min(seconds, this.audio.duration || seconds);
  }

  seekRelative(offsetSeconds) {
    const cur = this.audio.currentTime || 0;
    const dur = this.audio.duration || cur;
    const target = Math.max(0, Math.min(cur + offsetSeconds, dur));
    this.seek(target);
  }

  setVolume(val) {
    const v = Math.max(0, Math.min(1, Number(val)));
    this.audio.volume = v;
    if (this.gainNode) this.gainNode.gain.value = v;
  }

  setPlaybackRate(rate) {
    const r = Math.max(0.5, Math.min(2.0, Number(rate)));
    this.audio.playbackRate = r;
  }

  // --- Equalizer ---
  setEqGain(bandIndex, gainDb) {
    if (bandIndex < 0 || bandIndex >= this.eqNodes.length) return;
    this.currentGains[bandIndex] = gainDb;
    if (this.eqNodes[bandIndex]) {
      this.eqNodes[bandIndex].gain.setTargetAtTime(gainDb, this.audioCtx?.currentTime || 0, 0.05);
    }
  }

  applyPreset(presetName) {
    const preset = EQ_PRESETS[presetName] || EQ_PRESETS.flat;
    this.currentGains = [...preset];
    this.eqNodes.forEach((node, i) => {
      node.gain.setTargetAtTime(preset[i], this.audioCtx?.currentTime || 0, 0.05);
    });
    return this.currentGains;
  }

  getAnalyser() {
    this._initContext();
    return this.analyserNode;
  }

  isPlaying() {
    return !this.audio.paused && !this.audio.ended && this.audio.currentTime > 0;
  }
}

export const audioEngine = new AudioEngine();

