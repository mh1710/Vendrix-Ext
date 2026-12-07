import { PARTICIPANT_ROLES } from './protocol.js';
import { sellerOptions } from './seller-panel.js';

const labels = {
  unassigned: 'Selecionar papel',
  seller: 'Vendedor',
  interlocutor: 'Cliente',
  team: 'Equipe de apoio',
  ignored: 'Ignorar',
};

export function bindParticipantsPanel(updateRole, updateSeller) {
  const list = document.getElementById('participant-list');
  const status = document.getElementById('participant-status');
  const rows = new Map();
  let currentSession;
  let formError;

  return function render({ sessionId, participants = [], sellers = [], phase, participantWarning }) {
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
        const profile = doc.createElement('select');
        profile.className = 'participant-profile';
        profile.append(new Option('Vincular perfil de vendedor', ''), ...sellerOptions(sellers));
        select.id = `participant-role-${rows.size}`;
        name.htmlFor = select.id;
        for (const role of PARTICIPANT_ROLES) {
          const option = doc.createElement('option');
          option.value = role;
          option.textContent = labels[role];
          select.append(option);
        }
        const session = sessionId;
        row = { name, select, profile, role: undefined, sellerId: undefined };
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
        profile.addEventListener('change', async () => {
          formError = undefined;
          status.textContent = '';
          try {
            await updateSeller(session, participant.id, profile.value || null);
          } catch (error) {
            if (currentSession !== session) return;
            profile.value = row.sellerId ?? '';
            formError = error.message;
            status.textContent = formError;
          }
        });
        element.append(name, select, profile);
        list.append(element);
        rows.set(participant.id, row);
      }
      if (row.name.textContent !== participant.label) row.name.textContent = participant.label;
      if (row.role !== participant.role || participantWarning) {
        row.role = participant.role;
        row.select.value = participant.role;
      }
      row.select.disabled = phase !== 'recording';
      row.profile.setAttribute('aria-label', `Perfil de vendedor de ${participant.label}`);
      row.profile.hidden = participant.role !== 'seller' || !sellers.length;
      row.profile.disabled = phase !== 'recording';
      if (row.sellerId !== participant.sellerId || participantWarning) {
        row.sellerId = participant.sellerId;
        row.profile.value = participant.sellerId ?? '';
      }
    }
    const hint = participants.length ? (
      participants.some(({ role }) => role === 'seller') ? '' : 'Selecione quem deve receber os insights.'
    ) : 'Os participantes aparecem quando as vozes são identificadas na transcrição.';
    const message = formError ?? participantWarning ?? hint;
    if (status.textContent !== message) status.textContent = message;
  };
}
