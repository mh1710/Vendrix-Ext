import { PARTICIPANT_ROLES } from './protocol.js';

const labels = {
  unassigned: 'Selecionar papel',
  seller: 'Vendedor',
  interlocutor: 'Cliente',
  team: 'Equipe de apoio',
  ignored: 'Ignorar',
};

export function bindParticipantsPanel(updateRole) {
  const list = document.getElementById('participant-list');
  const status = document.getElementById('participant-status');
  const rows = new Map();
  let currentSession;
  let formError;

  return function render({ sessionId, participants = [], phase, participantWarning }) {
    if (currentSession !== sessionId) {
      currentSession = sessionId;
      list.replaceChildren();
      rows.clear();
      formError = undefined;
    }
    for (const participant of participants) {
      let row = rows.get(participant.id);
      if (!row) {
        const doc = list.ownerDocument;
        const element = doc.createElement('li');
        element.className = 'participant-row';
        const name = doc.createElement('label');
        const select = doc.createElement('select');
        select.id = `participant-role-${rows.size}`;
        name.htmlFor = select.id;
        for (const role of PARTICIPANT_ROLES) {
          const option = doc.createElement('option');
          option.value = role;
          option.textContent = labels[role];
          select.append(option);
        }
        const session = sessionId;
        row = { name, select, role: undefined };
        select.addEventListener('change', async () => {
          formError = undefined;
          status.textContent = '';
          try {
            await updateRole(session, participant.id, select.value);
          } catch (error) {
            if (currentSession !== session) return;
            select.value = row.role;
            formError = error.message;
            status.textContent = formError;
          }
        });
        element.append(name, select);
        list.append(element);
        rows.set(participant.id, row);
      }
      if (row.name.textContent !== participant.label) row.name.textContent = participant.label;
      if (row.role !== participant.role || participantWarning) {
        row.role = participant.role;
        row.select.value = participant.role;
      }
      row.select.disabled = phase !== 'recording';
    }
    const hint = participants.length ? (
      participants.some(({ role }) => role === 'seller') ? '' : 'Selecione quem deve receber os insights.'
    ) : 'Os participantes aparecem quando as vozes são identificadas na transcrição.';
    const message = formError ?? participantWarning ?? hint;
    if (status.textContent !== message) status.textContent = message;
  };
}
