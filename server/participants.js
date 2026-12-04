import { PARTICIPANT_ROLES, speakerLabel } from '../extension/protocol.js';

function normalizedName(value = '') {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function createParticipants({ captureMode, sellerName, managed }) {
  const people = new Map();
  const selectedRoles = new Map();
  const matchingSellers = new Set();
  const defaultSellerName = managed ? '' : normalizedName(sellerName);

  if (captureMode === 'browser') people.set('local', { id: 'local', label: 'Você', track: 'mic' });

  function roleOf(id) {
    if (selectedRoles.has(id)) return selectedRoles.get(id);
    const person = people.get(id);
    if (person?.track === 'mic') return 'seller';
    if (managed || !person) return 'unassigned';
    if (person.track === 'meet') return 'interlocutor';
    if (matchingSellers.size === 1 && matchingSellers.has(id)) return 'seller';
    if (defaultSellerName && person.named && !matchingSellers.has(id)) return 'interlocutor';
    return 'unassigned';
  }

  return {
    managed,
    roleOf,
    observe({ speakerId: id, speakerName, track }) {
      if (managed && id === 'remote-unknown') return false;
      const label = speakerLabel(id, speakerName);
      const named = Boolean(speakerName);
      const previous = people.get(id);
      if (previous?.label === label && Boolean(previous.named) === named) return false;
      people.set(id, { id, label, track, named });
      if (track === 'attendee' && defaultSellerName && normalizedName(speakerName) === defaultSellerName) matchingSellers.add(id);
      else matchingSellers.delete(id);
      return true;
    },
    setRole(id, role) {
      if (!managed || !people.has(id) || !PARTICIPANT_ROLES.includes(role)) return false;
      selectedRoles.set(id, role);
      return true;
    },
    list() {
      return [...people.values()].map(({ id, label }) => ({ id, label, role: roleOf(id) }));
    },
  };
}
