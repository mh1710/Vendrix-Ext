import { PORTAL_URL } from './protocol.js';

const labels = { concern: 'Preocupação', positive: 'Posição favorável', neutral: 'Fala factual', unclear: 'Tom ambíguo' };
const feedbackLabels = { correction: 'Correção', affirmation: 'Afirmação' };
const seconds = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function bindCoachingPanel(formatTime) {
  const elements = Object.fromEntries([
    'coaching', 'coaching-opportunity', 'coaching-status', 'suggestion', 'suggestion-kind', 'suggestion-target', 'suggestion-text', 'suggestion-evidence',
    'dismiss-suggestion', 'sentiment', 'sentiment-label', 'sentiment-evidence', 'pause-signal', 'overlap-signal', 'pace-signal',
    'meeting-material', 'material-question', 'material-sources',
  ].map((id) => [id, document.getElementById(id)]));
  let previousSuggestion;
  let previousSentiment;
  let previousSession;
  let previousMaterial;

  function write(id, text) {
    if (elements[id].textContent !== text) elements[id].textContent = text;
  }

  function citation({ label, startMs, text }) {
    return `${Number.isFinite(startMs) ? `${formatTime(startMs)} · ` : ''}${label} · ${text}`;
  }

  function sourceItem(source, document) {
    const item = document.createElement('li');
    if (source.kind === 'document') {
      const link = document.createElement('a');
      const url = new URL(PORTAL_URL);
      url.searchParams.set('fonte', source.id);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = source.label;
      const excerpt = document.createElement('p');
      excerpt.textContent = source.text;
      item.append(link, excerpt);
    } else {
      item.textContent = citation(source);
    }
    return item;
  }

  elements['dismiss-suggestion'].addEventListener('click', () => { elements.suggestion.hidden = true; });

  return function render(state) {
    elements.coaching.hidden = !state.sessionId;
    const title = state.opportunity?.name ?? '';
    elements['coaching-opportunity'].hidden = !title;
    write('coaching-opportunity', title);
    const sources = [state.coachingLocal && 'Orientação imediata', state.coachingProvider].filter(Boolean);
    const setup = state.captureMode === 'attendee'
      ? 'Selecione os vendedores nos papéis da reunião para receber orientação.'
      : 'Configure a transcrição no servidor para receber orientação.';
    write('coaching-status', state.coachingWarning ?? (sources.join(' · ') || setup));

    const { pauseMs, overlap, paceWpm } = state.signals ?? {};
    write('pause-signal', pauseMs ? `${seconds.format(pauseMs / 1000)} s` : '—');
    write('overlap-signal', overlap ? `${seconds.format(overlap.durationMs / 1000)} s` : '—');
    write('pace-signal', paceWpm ? `${paceWpm} palavras/min` : '—');

    const { suggestion, sentiment } = state;
    const newSession = previousSession !== state.sessionId;
    previousSession = state.sessionId;
    const material = state.phase === 'recording' ? state.material : null;
    const signature = JSON.stringify(material);
    if (newSession || previousMaterial !== signature) {
      previousMaterial = signature;
      elements['meeting-material'].hidden = !material;
      write('material-question', material ? citation(material.question) : '');
      const list = elements['material-sources'];
      list.replaceChildren(...(material?.sources ?? []).map((source) => sourceItem(source, list.ownerDocument)));
    }
    if (newSession || previousSuggestion !== suggestion?.id) {
      previousSuggestion = suggestion?.id;
      elements.suggestion.hidden = !suggestion;
      if (suggestion) {
        write('suggestion-kind', feedbackLabels[suggestion.kind] ?? feedbackLabels.correction);
        elements['suggestion-target'].hidden = !suggestion.target;
        write('suggestion-target', suggestion.target ? `Para ${suggestion.target.label}` : '');
        write('suggestion-text', suggestion.text);
        elements['suggestion-evidence'].replaceChildren(...suggestion.evidence.map((source) => sourceItem(source, elements.suggestion.ownerDocument)));
      }
    }
    if (newSession || previousSentiment !== sentiment?.id) {
      previousSentiment = sentiment?.id;
      elements.sentiment.hidden = !sentiment;
      if (sentiment) {
        write('sentiment-label', labels[sentiment.label]);
        write('sentiment-evidence', citation(sentiment.evidence));
      }
    }
  };
}
