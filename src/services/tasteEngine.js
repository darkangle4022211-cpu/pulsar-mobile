/**
 * User Taste & Mood Recommendation Engine for Pulsar Mobile
 * Learns listening habits, dwell time, completions, skips, and mood affinities.
 */

const STORAGE_KEY = 'pulsar_taste_profile';

export const MOOD_QUERIES = {
  all: 'top music hits 2026',
  chill: 'chill lofi beats relax study music',
  workout: 'workout gym hype phonk energetic',
  party: 'party dance pop club hits',
  focus: 'deep focus ambient binaural study',
  synthwave: 'synthwave retrowave night drive neon'
};

class TasteEngine {
  constructor() {
    this.profile = this._loadProfile();
  }

  _loadProfile() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      history: [],
      artistAffinities: {},
      moodScores: { chill: 5, workout: 5, party: 5, focus: 5, synthwave: 5 },
      trackStats: {}
    };
  }

  _saveProfile() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.profile));
    } catch (_) {}
  }

  recordTrackPlay(track, playedSeconds = 0, completed = false, skipped = false) {
    if (!track || !track.id) return;
    const tId = track.id;

    // 1. Track stats
    if (!this.profile.trackStats[tId]) {
      this.profile.trackStats[tId] = {
        track,
        plays: 0,
        completes: 0,
        skips: 0,
        dwellSecs: 0,
        lastPlayed: Date.now()
      };
    }
    const stat = this.profile.trackStats[tId];
    stat.plays += 1;
    stat.dwellSecs += Math.round(playedSeconds);
    stat.lastPlayed = Date.now();
    stat.track = track; // update metadata

    if (completed) stat.completes += 1;
    if (skipped) stat.skips += 1;

    // 2. Artist affinity
    const artist = track.artist || 'Unknown';
    if (!this.profile.artistAffinities[artist]) {
      this.profile.artistAffinities[artist] = 0;
    }
    const delta = completed ? 5 : skipped ? -2 : 2;
    this.profile.artistAffinities[artist] = Math.max(0, this.profile.artistAffinities[artist] + delta);

    // 3. History record (capped at 50)
    this.profile.history.unshift({
      trackId: tId,
      track,
      timestamp: Date.now()
    });
    if (this.profile.history.length > 50) {
      this.profile.history = this.profile.history.slice(0, 50);
    }

    this._saveProfile();
  }

  recordMoodClick(mood) {
    if (this.profile.moodScores[mood] !== undefined) {
      this.profile.moodScores[mood] += 3;
      this._saveProfile();
    }
  }

  getListenAgain(limit = 8) {
    const list = Object.values(this.profile.trackStats)
      .map((stat) => {
        const score = (stat.plays * 3) + (stat.completes * 5) - (stat.skips * 3);
        const recencyHours = Math.max(0.1, (Date.now() - stat.lastPlayed) / (1000 * 60 * 60));
        const finalRank = score / Math.sqrt(recencyHours);
        return { track: stat.track, score: finalRank, lastPlayed: stat.lastPlayed };
      })
      .sort((a, b) => b.score - a.score || b.lastPlayed - a.lastPlayed)
      .map((item) => item.track);

    return list.slice(0, limit);
  }

  getQuickPicks(pool = [], limit = 6) {
    // Score pool tracks against user's artist affinities
    const scored = pool.map((track) => {
      const artScore = this.profile.artistAffinities[track.artist] || 0;
      const tStat = this.profile.trackStats[track.id];
      const familiarity = tStat ? tStat.plays * 2 : 0;
      return { track, weight: artScore + familiarity + (Math.random() * 2) };
    });

    scored.sort((a, b) => b.weight - a.weight);
    return scored.slice(0, limit).map((s) => s.track);
  }

  getTopMood() {
    let topMood = 'all';
    let max = -1;
    for (const [mood, score] of Object.entries(this.profile.moodScores)) {
      if (score > max) {
        max = score;
        topMood = mood;
      }
    }
    return topMood;
  }
}

export const tasteEngine = new TasteEngine();

