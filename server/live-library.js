import { speakerLabel } from '../extension/protocol.js';

const WINDOW_MS = 25_000;
const QUESTION = /^(?:qual|quais|quanto|quanta|quantos|quantas|como|onde|quando|quem|por que|voces (?:tem|oferecem|fazem|conseguem)|pode explicar|poderia explicar)\b/;
const minimumScore = 0.50;

function question(segment) {
  const words = segment.text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  return words.length >= 12 && (words.includes('?') || QUESTION.test(words));
}

export function createLiveLibrary({ rag, opportunityId, roleOf, onChange }) {
  const recent = new Map();
  const delivered = new Map();
  let selected;
  let current;
  let controller;
  let expiry;
  let stopped = false;

  function retire(publish = true) {
    controller?.abort();
    clearTimeout(expiry);
    if (!current) return;
    current = null;
    if (publish) onChange(null);
  }

  async function find(entry, signal) {
    const spoken = entry.segment;
    try {
      const matches = await rag.search({ query: spoken.text.slice(0, 1000), opportunityId, limit: 3, timeout: 8_000, signal });
      if (signal.aborted || stopped || selected !== entry) return;
      const sources = matches.filter(({ score, opportunity_id }) => Number.isFinite(score) && score >= minimumScore &&
        (!opportunity_id || opportunity_id === opportunityId)).slice(0, 2).map((match) => ({
        id: match.id, kind: 'document', label: `${match.name} · v${match.version} · ${match.locator}`,
        text: match.text.slice(0, 1000), documentId: match.document_id, versionId: match.version_id,
      }));
      if (!sources.length) return;
      current = {
        question: { id: spoken.id, speakerId: spoken.speakerId, label: speakerLabel(spoken.speakerId, spoken.speakerName), startMs: spoken.startMs, text: spoken.text },
        sources,
      };
      delivered.set(spoken.id, current);
      onChange(current);
    } catch {
      // Captura e orientação local seguem enquanto a biblioteca volta a responder.
    }
  }

  function refresh() {
    if (stopped) return;
    const entry = [...recent.values()].filter(({ segment }) => roleOf(segment.speakerId) === 'interlocutor')
      .sort((left, right) => right.segment.endMs - left.segment.endMs)[0];
    if (entry === selected) return;
    selected = entry;
    retire();
    if (!entry || !question(entry.segment) || Date.now() - entry.receivedAt >= WINDOW_MS) return;
    controller = new AbortController();
    expiry = setTimeout(retire, WINDOW_MS - (Date.now() - entry.receivedAt));
    expiry.unref();
    void find(entry, controller.signal);
  }

  return {
    add(segment) {
      if (stopped) return;
      const previous = recent.get(segment.id);
      recent.set(segment.id, { segment, receivedAt: previous?.receivedAt ?? Date.now() });
      if (recent.size > 24) recent.delete(recent.keys().next().value);
      refresh();
    },
    refresh,
    sourcesFor(transcript) {
      return current && transcript.some(({ id }) => id === current.question.id) ? current.sources : [];
    },
    stop() {
      stopped = true;
      retire(false);
    },
    archive(segments) {
      const final = new Map(segments.map((segment) => [segment.id, segment]));
      return [...delivered.values()].filter(({ question: spoken }) => final.get(spoken.id)?.text === spoken.text && roleOf(spoken.speakerId) === 'interlocutor');
    },
  };
}
