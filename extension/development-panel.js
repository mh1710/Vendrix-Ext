import { MEETING_PROFILES } from './protocol.js';
import { speechEvidence } from './seller-panel.js';
import { PRACTICE_SKILLS } from './practice-skills.js';

export function meetingProfileOptions(select) {
  select.replaceChildren(new Option('Detecção automática', 'auto'), ...Object.entries(MEETING_PROFILES)
    .map(([id, name]) => new Option(name, id)));
}

export function bindDevelopmentPanel(formatTime, setProfile, markShown) {
  const elements = Object.fromEntries([
    'development-live', 'live-meeting-profile', 'profile-detected', 'profile-label', 'profile-evidence',
    'development-warning', 'development-card', 'development-kind', 'development-target',
    'development-text', 'development-citations', 'development-evidence',
  ].map((id) => [id, document.getElementById(id)]));
  const section = elements['development-live'];
  const selector = elements['live-meeting-profile'];
  const cardElement = elements['development-card'];
  const marked = new Set();
  let current;
  let signature;
  let cardId;
  meetingProfileOptions(selector);

  function note(message) {
    elements['development-warning'].textContent = message ?? '';
    elements['development-warning'].hidden = !message;
  }

  selector.addEventListener('change', async () => {
    try {
      await setProfile(current.sessionId, selector.value);
    } catch (error) {
      selector.value = current.development.mode;
      note(error.message);
    }
  });

  function acknowledge() {
    const id = current?.development?.card?.id;
    if (!id || section.hidden || marked.has(id) || section.ownerDocument.visibilityState !== 'visible') return;
    const { sessionId } = current;
    marked.add(id);
    section.ownerDocument.defaultView.requestAnimationFrame(() => {
      if (current.sessionId !== sessionId || section.hidden || current.development?.card?.id !== id ||
          section.ownerDocument.visibilityState !== 'visible') {
        marked.delete(id);
        return;
      }
      void markShown(sessionId, id).catch(() => marked.delete(id));
    });
  }
  document.addEventListener('visibilitychange', acknowledge);

  return function render(view) {
    const { development, phase, developmentWarning } = view;
    if (current?.sessionId !== view.sessionId) marked.clear();
    current = view;
    section.hidden = phase !== 'recording' || !development;
    if (section.hidden) return;
    selector.value = development.mode;
    const { profile, card } = development;
    const source = profile.evidence;
    elements['profile-detected'].hidden = !source;
    elements['profile-label'].textContent = `Detectado · ${MEETING_PROFILES[profile.id]}`;
    elements['profile-evidence'].textContent = source ? `${source.label} · ${formatTime(source.startMs)} · ${source.text}` : '';
    note(developmentWarning);

    const next = JSON.stringify(card);
    if (next !== signature) {
      signature = next;
      cardElement.hidden = !card;
      if (card) {
        const reminder = card.kind === 'reminder';
        elements['development-kind'].textContent = reminder ? 'Lembrete de prática' : 'Acerto observado';
        elements['development-target'].textContent = `Para ${card.seller.name}`;
        elements['development-text'].textContent = PRACTICE_SKILLS[card.criterion.id]?.[card.kind] ?? card.criterion.label;
        if (cardId !== card.id) elements['development-citations'].open = false;
        speechEvidence(elements['development-evidence'], card.evidence, formatTime);
      }
      cardId = card?.id;
    }
    acknowledge();
  };
}
