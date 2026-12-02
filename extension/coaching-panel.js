const labels = { concern: 'Preocupação', positive: 'Posição favorável', neutral: 'Fala factual', unclear: 'Tom ambíguo' };
const seconds = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function bindCoachingPanel(formatTime) {
  const elements = Object.fromEntries([
    'coaching', 'coaching-opportunity', 'coaching-status', 'suggestion', 'suggestion-text', 'suggestion-evidence',
    'dismiss-suggestion', 'sentiment', 'sentiment-label', 'sentiment-evidence', 'pause-signal', 'overlap-signal', 'pace-signal',
  ].map((id) => [id, document.getElementById(id)]));
  let previousAnalysis;
  let previousSession;

  function write(id, text) {
    if (elements[id].textContent !== text) elements[id].textContent = text;
  }

  function citation({ label, startMs, text }) {
    return `${Number.isFinite(startMs) ? `${formatTime(startMs)} · ` : ''}${label} · ${text}`;
  }

  elements['dismiss-suggestion'].addEventListener('click', () => { elements.suggestion.hidden = true; });

  return function render(state) {
    elements.coaching.hidden = !state.sessionId;
    const title = state.opportunity?.name ?? '';
    elements['coaching-opportunity'].hidden = !title;
    write('coaching-opportunity', title);
    const status = state.coachingWarning ?? (state.coachingProvider
      ? `${state.coachingProvider} · ${state.phase === 'recording' ? 'análise durante a reunião' : 'análise da sessão'}`
      : 'Para receber sugestões, configure transcrição e IA no servidor.');
    write('coaching-status', status);

    const { pauseMs, overlap, paceWpm } = state.signals ?? {};
    write('pause-signal', pauseMs ? `${seconds.format(pauseMs / 1000)} s` : '—');
    write('overlap-signal', overlap ? `${seconds.format(overlap.durationMs / 1000)} s` : '—');
    write('pace-signal', paceWpm ? `${paceWpm} palavras/min` : '—');

    if (previousSession === state.sessionId && previousAnalysis === state.analysis?.id) return;
    previousSession = state.sessionId;
    previousAnalysis = state.analysis?.id;
    const { suggestion, sentiment } = state.analysis ?? {};
    elements.suggestion.hidden = !suggestion;
    elements.sentiment.hidden = !sentiment;
    if (suggestion) {
      write('suggestion-text', suggestion.text);
      elements['suggestion-evidence'].replaceChildren(...suggestion.evidence.map((source) => {
        const item = document.createElement('li');
        item.textContent = citation(source);
        return item;
      }));
    }
    if (sentiment) {
      write('sentiment-label', labels[sentiment.label]);
      write('sentiment-evidence', citation(sentiment.evidence));
    }
  };
}
