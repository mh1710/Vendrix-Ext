import { MEMORY_URL, speakerLabel } from './protocol.js';
import { bindCommercialPanel } from './commercial-panel.js';

const selectionKey = 'vendrix.opportunity';

export function memoryRequest(type, fields = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(MEMORY_URL);
    let finished = false;
    const timer = setTimeout(() => finish(new Error('O servidor demorou para responder.')), 6000);

    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      if (error) reject(error);
      else resolve(result);
    }

    socket.addEventListener('open', () => socket.send(JSON.stringify({ type, ...fields })));
    socket.addEventListener('message', ({ data }) => {
      try {
        const reply = JSON.parse(data);
        if (reply.type === 'memory.result') finish(null, reply.result);
        else finish(new Error(reply.message || 'Resposta da memória inválida.'));
      } catch (error) {
        finish(error);
      }
    });
    socket.addEventListener('close', () => finish(new Error('Memória indisponível. Verifique o servidor local.')));
  });
}

function option(value, label) {
  return new Option(label, value);
}

export function bindMemoryPanel(formatTime) {
  const elements = Object.fromEntries([
    'memory', 'memory-title', 'opportunity', 'opportunity-editor', 'opportunity-name', 'opportunity-context',
    'opportunity-history', 'memory-notes', 'memory-commercial', 'playbook-editor', 'playbook', 'memory-notice',
    'review-note', 'note-editor', 'note-text', 'note-segment', 'note-notice',
  ].map((id) => [id, document.getElementById(id)]));
  const picker = elements.opportunity;
  const notice = elements['memory-notice'];
  const renderCommercial = bindCommercialPanel(elements['memory-commercial'], formatTime);
  let selectedId = null;
  let opportunities;
  let loading;
  let saving = 0;
  let reviewId;
  let reviewCount = 0;
  let reviewSession;

  async function select(id) {
    const picked = opportunities.find((item) => item.id === id);
    selectedId = picked?.id ?? null;
    if (picked) localStorage.setItem(selectionKey, picked.id);
    else localStorage.removeItem(selectionKey);
    elements['memory-title'].textContent = picked ? `Memória · ${picked.name}` : 'Memória comercial';
    elements['opportunity-editor'].hidden = !picked && id !== 'new';
    elements['opportunity-history'].hidden = true;
    renderCommercial(null);
    elements['opportunity-name'].value = picked?.name ?? '';
    elements['opportunity-context'].value = '';
    picker.value = id;
    if (!picked) return;

    const item = await memoryRequest('memory.get', { id });
    if (selectedId !== id) return;
    elements['opportunity-context'].value = item.context;
    renderCommercial(item.commercial);
    const list = elements['memory-notes'];
    list.replaceChildren(...item.history.map((note) => {
      const li = document.createElement('li');
      li.textContent = `${formatTime(note.startMs)} · ${note.text}`;
      return li;
    }));
    elements['opportunity-history'].hidden = !item.history.length;
  }

  function options() {
    picker.replaceChildren(option('', 'Sem oportunidade'), ...opportunities.map(({ id, name }) => option(id, name)), option('new', 'Nova oportunidade…'));
  }

  async function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const listing = await memoryRequest('memory.list');
        opportunities = listing.opportunities;
        elements.playbook.value = listing.playbook;
        const saved = localStorage.getItem(selectionKey);
        options();
        picker.disabled = false;
        notice.textContent = '';
        await select(opportunities.some(({ id }) => id === saved) ? saved : '');
      } catch (error) {
        notice.textContent = error.message;
      }
    })();
    try { await loading; } finally { loading = null; }
  }

  elements.memory.addEventListener('toggle', () => {
    if (elements.memory.open && !opportunities) void load();
  });
  if (elements.memory.open || localStorage.getItem(selectionKey)) void load();

  picker.addEventListener('change', async () => {
    notice.textContent = '';
    const choice = picker.value;
    picker.disabled = true;
    try {
      await select(choice);
    } catch (error) {
      notice.textContent = error.message;
      await select('');
    } finally {
      picker.disabled = false;
    }
  });

  function submit(form, status, action) {
    const button = form.querySelector('button[type="submit"]');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      saving++;
      button.disabled = true;
      status.textContent = 'Salvando…';
      try {
        status.textContent = await action();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        saving--;
        button.disabled = false;
      }
    });
  }

  submit(elements['playbook-editor'], notice, async () => {
    await memoryRequest('memory.savePlaybook', { playbook: elements.playbook.value });
    return 'Playbook salvo.';
  });

  submit(elements['opportunity-editor'], notice, async () => {
    picker.disabled = true;
    try {
      const saved = await memoryRequest('memory.saveOpportunity', {
        id: selectedId, name: elements['opportunity-name'].value, context: elements['opportunity-context'].value,
      });
      const index = opportunities.findIndex(({ id }) => id === saved.id);
      if (index >= 0) opportunities[index] = saved;
      else opportunities.push(saved);
      options();
      await select(saved.id);
      return 'Oportunidade salva para a próxima gravação.';
    } finally {
      picker.disabled = false;
    }
  });

  submit(elements['note-editor'], elements['note-notice'], async () => {
    const current = reviewSession;
    await memoryRequest('memory.saveNote', {
      opportunityId: current.opportunity.id, sessionId: current.sessionId,
      segmentId: elements['note-segment'].value, text: elements['note-text'].value,
    });
    if (current.sessionId === reviewSession?.sessionId) elements['note-text'].value = '';
    if (picker.value === current.opportunity.id) await select(current.opportunity.id);
    return 'Nota guardada para as próximas reuniões desta oportunidade.';
  });

  return {
    get opportunityId() { return selectedId; },
    get busy() { return Boolean(loading || saving || (opportunities && picker.disabled)); },
    hideDuringCapture(hidden) { elements.memory.hidden = hidden; },
    review(result, segments) {
      reviewSession = result;
      const visible = Boolean(result?.opportunity && segments.size);
      elements['review-note'].hidden = !visible;
      if (!visible || (reviewId === result.sessionId && reviewCount === segments.size)) return;
      if (reviewId !== result.sessionId) {
        elements['note-text'].value = '';
        elements['note-notice'].textContent = '';
        elements['review-note'].open = false;
        if (result.commercial && result.opportunity.id === selectedId) {
          const id = selectedId;
          memoryRequest('memory.get', { id }).then((item) => {
            if (selectedId === id) renderCommercial(item.commercial);
          }).catch((error) => { if (selectedId === id) notice.textContent = error.message; });
        }
      }
      reviewId = result.sessionId;
      reviewCount = segments.size;
      const list = [...segments.values()].sort((left, right) => left.startMs - right.startMs);
      elements['note-segment'].replaceChildren(option('', 'Selecione uma fala…'), ...list.map((segment) => {
        const label = `${formatTime(segment.startMs)} · ${speakerLabel(segment.speakerId, segment.speakerName)} · ${segment.text.slice(0, 100)}`;
        return option(segment.id, label);
      }));
    },
  };
}
