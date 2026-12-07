import { memoryRequest } from './memory-panel.js';
import { MEETING_PROFILES } from './protocol.js';
import { PRACTICE_SKILLS } from './practice-skills.js';

const selectionKey = 'vendrix.seller';

export function sellerOptions(sellers) {
  const counts = new Map();
  for (const { name } of sellers) {
    const key = name.toLocaleLowerCase('pt-BR');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return sellers.map(({ id, name }) => new Option(counts.get(name.toLocaleLowerCase('pt-BR')) > 1 ? `${name} · ${id.slice(0, 6)}` : name, id));
}

export function speechEvidence(list, evidence, formatTime) {
  const document = list.ownerDocument;
  list.replaceChildren(...evidence.map(({ label, startMs, text }) => {
    const item = document.createElement('li');
    item.textContent = `${label} · ${formatTime(startMs)} · ${text}`;
    return item;
  }));
}

export function bindSellerPanel(formatTime) {
  const elements = Object.fromEntries([
    'seller-development', 'seller-profile', 'seller-form', 'seller-name', 'seller-notice', 'seller-record',
    'seller-focus', 'seller-end-focus', 'seller-counts', 'seller-observations',
  ].map((id) => [id, document.getElementById(id)]));
  const section = elements['seller-development'];
  const picker = elements['seller-profile'];
  const notice = elements['seller-notice'];
  const createButton = elements['seller-form'].querySelector('button[type="submit"]');
  let sellers = [];
  let selectedId;
  let loaded = false;
  let busy = false;
  let lastReviewedSession;

  function options() {
    picker.replaceChildren(new Option('Sem perfil selecionado', ''), ...sellerOptions(sellers));
    picker.value = selectedId ?? '';
  }

  async function run(action) {
    if (busy) return;
    busy = picker.disabled = createButton.disabled = true;
    notice.textContent = '';
    try {
      await action();
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      busy = createButton.disabled = false;
      picker.disabled = !loaded;
    }
  }

  function button(doc, label, action) {
    const element = doc.createElement('button');
    element.className = 'secondary';
    element.type = 'button';
    element.textContent = label;
    element.addEventListener('click', () => void run(action));
    return element;
  }

  function renderObservation(observation, focus) {
    const { id, sellerId, criterion, kind, profile, startedAt, evidence, review } = observation;
    const doc = section.ownerDocument;
    const item = doc.createElement('article');
    item.className = 'seller-observation';
    item.dataset.kind = kind;
    const title = doc.createElement('h3');
    title.textContent = `${kind === 'demonstrated' ? 'Acerto' : 'Ponto de atenção'} · ${criterion.label}`;
    const context = doc.createElement('p');
    context.className = 'note';
    context.textContent = `${MEETING_PROFILES[profile]} · ${new Date(startedAt).toLocaleDateString('pt-BR')} · ${review.status === 'confirmed' ? 'Revisado' : 'Para revisar'}`;
    const references = doc.createElement('details');
    const summary = doc.createElement('summary');
    summary.textContent = 'Ver falas';
    const list = doc.createElement('ul');
    list.className = 'memory-notes';
    speechEvidence(list, evidence, formatTime);
    references.append(summary, list);
    const actions = doc.createElement('div');
    actions.className = 'seller-actions';

    async function reviewAs(action, correctedSellerId) {
      await memoryRequest('seller.review', { observationId: id, sellerId, action, correctedSellerId });
      await loadProfile();
      if (action === 'reassign') notice.textContent = 'Observação movida para revisão no perfil selecionado.';
    }
    if (review.status === 'pending') actions.append(button(doc, 'Confirmar', () => reviewAs('confirm')));
    if (review.status === 'confirmed' && kind === 'missed' && focus?.observationId !== id) {
      actions.append(button(doc, 'Praticar', async () => {
        await memoryRequest('seller.focus', { observationId: id, sellerId });
        await loadProfile();
      }));
    }
    actions.append(button(doc, 'Descartar', () => reviewAs('dismiss')));
    const others = sellers.filter(({ id }) => id !== sellerId);
    if (others.length) {
      const select = doc.createElement('select');
      select.setAttribute('aria-label', 'Perfil correto de quem falou');
      select.append(new Option('Corrigir autoria…', ''), ...sellerOptions(sellers).filter(({ value }) => value !== sellerId));
      const change = button(doc, 'Reatribuir', () => reviewAs('reassign', select.value));
      change.disabled = true;
      select.addEventListener('change', () => { change.disabled = !select.value; });
      actions.append(select, change);
    }
    item.append(title, context);
    const exercise = PRACTICE_SKILLS[criterion.id]?.exercise;
    if (kind === 'missed' && exercise) {
      const practice = doc.createElement('p');
      practice.textContent = exercise;
      item.append(practice);
    }
    item.append(references, actions);
    return item;
  }

  async function loadProfile() {
    elements['seller-record'].hidden = true;
    if (!selectedId) return;
    const { focus, counts, observations } = await memoryRequest('seller.get', { sellerId: selectedId });
    const doc = section.ownerDocument;
    elements['seller-focus'].textContent = focus ? `Em prática · ${focus.criterion.label}` : 'Escolha um ponto de atenção revisado para praticar.';
    elements['seller-end-focus'].hidden = !focus;
    const stats = counts.map(({ criterion, profile, demonstrated, eligible, withoutReminder }) => {
      const item = doc.createElement('li');
      item.textContent = `${MEETING_PROFILES[profile]} · ${criterion.label} · ${demonstrated} de ${eligible} chances com a habilidade demonstrada · ${withoutReminder} sem lembrete registrado`;
      return item;
    });
    elements['seller-counts'].replaceChildren(...stats);
    elements['seller-counts'].hidden = !stats.length;
    elements['seller-observations'].replaceChildren(...observations.map((observation) => renderObservation(observation, focus)));
    if (!observations.length) {
      const empty = doc.createElement('p');
      empty.className = 'note';
      empty.textContent = 'As observações das reuniões vinculadas aparecem aqui.';
      elements['seller-observations'].append(empty);
    }
    elements['seller-record'].hidden = false;
  }

  async function initialize() {
    sellers = await memoryRequest('seller.list');
    const storedId = localStorage.getItem(selectionKey);
    selectedId = sellers.find(({ id }) => id === storedId)?.id;
    loaded = true;
    options();
    await loadProfile();
  }

  section.addEventListener('toggle', () => { if (section.open && !loaded) void run(initialize); });
  picker.addEventListener('change', () => void run(async () => {
    selectedId = picker.value || undefined;
    if (selectedId) localStorage.setItem(selectionKey, selectedId);
    else localStorage.removeItem(selectionKey);
    await loadProfile();
  }));
  elements['seller-form'].addEventListener('submit', (event) => {
    event.preventDefault();
    void run(async () => {
      const seller = await memoryRequest('seller.create', { name: elements['seller-name'].value });
      selectedId = seller.id;
      localStorage.setItem(selectionKey, seller.id);
      sellers.push(seller);
      loaded = true;
      options();
      elements['seller-name'].value = '';
      await loadProfile();
    });
  });
  elements['seller-end-focus'].addEventListener('click', () => void run(async () => {
    await memoryRequest('seller.focus', { sellerId: selectedId, observationId: null });
    await loadProfile();
  }));

  return {
    get sellerId() { return selectedId; },
    get busy() { return busy; },
    show(visible) {
      const entering = section.hidden && visible;
      section.hidden = !visible;
      if (entering && !loaded && (section.open || localStorage.getItem(selectionKey))) void run(initialize);
    },
    review(result) {
      if (!result?.development?.observationCount || result.development.reviewUnavailable || lastReviewedSession === result.sessionId) return;
      lastReviewedSession = result.sessionId;
      if (loaded) void run(loadProfile);
    },
  };
}
