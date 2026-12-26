/**
 * Synchronized LRC Lyrics Parser (Offline)
 * Parses standard [mm:ss.xx] timestamped lines with O(1) monotonic seeking.
 */

export function parseLRC(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];

  const lines = lrcText.split('\n');
  const timeRegex = /\[(\d{2}):(\d{2})(?:\.(\d{2,3}))?\]/g;
  const result = [];

  for (const line of lines) {
    const text = line.replace(timeRegex, '').trim();
    if (!text) continue;

    let match;
    timeRegex.lastIndex = 0;
    while ((match = timeRegex.exec(line)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const milliseconds = match[3] ? parseInt(match[3].padEnd(3, '0'), 10) : 0;
      const totalSeconds = minutes * 60 + seconds + milliseconds / 1000;

      result.push({
        time: totalSeconds,
        text
      });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

/**
 * Fast O(1) monotonic search or O(log N) binary search for active lyrics line
 */
export function findActiveLyricIndex(lyrics, currentTime, lastIndex = 0) {
  if (!lyrics || lyrics.length === 0) return -1;

  // 1. Monotonic fast-path (99% of playback frames)
  if (
    lastIndex >= 0 &&
    lastIndex < lyrics.length &&
    currentTime >= lyrics[lastIndex].time &&
    (lastIndex === lyrics.length - 1 || currentTime < lyrics[lastIndex + 1].time)
  ) {
    return lastIndex;
  }

  if (lastIndex + 1 < lyrics.length && currentTime >= lyrics[lastIndex + 1].time) {
    if (lastIndex + 2 >= lyrics.length || currentTime < lyrics[lastIndex + 2].time) {
      return lastIndex + 1;
    }
  }

  // 2. Binary search fallback on scrubber drag
  let low = 0;
  let high = lyrics.length - 1;
  let best = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lyrics[mid].time <= currentTime) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best;
}

