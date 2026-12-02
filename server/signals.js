import { BYTES_PER_FRAME, SAMPLE_RATE } from '../extension/protocol.js';

function activity(pcm) {
  let local = 0;
  let remote = 0;
  let count = 0;
  // A subsample is enough to estimate level for each PCM block.
  for (let offset = 0; offset < pcm.length; offset += BYTES_PER_FRAME * 4) {
    local += pcm.readInt16LE(offset) ** 2;
    remote += pcm.readInt16LE(offset + 2) ** 2;
    count++;
  }
  const threshold = (0.015 * 32768) ** 2 * count;
  return { local: local > threshold, remote: remote > threshold };
}

export function createSpeechSignals() {
  let recentOverlap;
  let audibleMs = 0;
  let silenceMs = 0;
  let overlapMs = 0;
  const statistics = { pauses: 0, longestPauseMs: 0, overlaps: 0, audibleOverlapMs: 0 };
  const localSpeech = [];

  return {
    audio(pcm, atMs) {
      const { local, remote } = activity(pcm);
      const durationMs = pcm.length / BYTES_PER_FRAME / SAMPLE_RATE * 1000;
      if (local || remote) {
        if (silenceMs > 0) audibleMs = 0;
        audibleMs += durationMs;
        silenceMs = 0;
      } else if (audibleMs >= 300) {
        if (silenceMs < 2_000 && silenceMs + durationMs >= 2_000) statistics.pauses++;
        silenceMs += durationMs;
        if (silenceMs >= 2_000) statistics.longestPauseMs = Math.max(statistics.longestPauseMs, Math.round(silenceMs));
      } else {
        audibleMs = 0;
      }

      if (local && remote) {
        const previous = overlapMs;
        overlapMs += durationMs;
        if (previous < 300 && overlapMs >= 300) {
          statistics.overlaps++;
          statistics.audibleOverlapMs += Math.round(overlapMs);
        } else if (overlapMs >= 300) {
          statistics.audibleOverlapMs += Math.round(durationMs);
        }
        if (overlapMs >= 300) recentOverlap = { atMs, durationMs: Math.round(overlapMs) };
      } else {
        overlapMs = 0;
      }
    },
    segment(segment) {
      if (segment.track !== 'mic' || segment.endMs <= segment.startMs) return;
      localSpeech.push({
        endMs: segment.endMs, durationMs: segment.endMs - segment.startMs,
        words: segment.text.trim().split(/\s+/).filter(Boolean).length,
      });
      if (localSpeech.length > 160) localSpeech.shift();
    },
    snapshot(atMs) {
      const recent = localSpeech.filter((segment) => atMs - segment.endMs <= 90_000);
      const duration = recent.reduce((total, segment) => total + segment.durationMs, 0);
      const words = recent.reduce((total, segment) => total + segment.words, 0);
      return {
        pauseMs: silenceMs >= 2_000 ? Math.round(silenceMs) : null,
        overlap: recentOverlap && atMs - recentOverlap.atMs <= 8_000 ? recentOverlap : null,
        paceWpm: duration >= 8_000 && words >= 12 ? Math.round(words * 60_000 / duration) : null,
      };
    },
    archive(atMs) { return { ...statistics, final: this.snapshot(atMs) }; },
  };
}
