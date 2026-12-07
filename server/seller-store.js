import { randomUUID } from 'node:crypto';
import { createJsonStore } from './json-store.js';
import { MemoryError } from './memory.js';

function sellerById(store, id) {
  const seller = store.sellers.find((item) => item.id === id);
  if (!seller) throw new MemoryError('Perfil de vendedor não encontrado nesta instalação.');
  return seller;
}

function observationById(store, sellerId, id) {
  const observation = store.observations.find((item) => item.id === id && item.sellerId === sellerId);
  if (!observation) throw new MemoryError('A observação não pertence ao perfil selecionado.');
  return observation;
}

function activeFocus(store, seller) {
  const origin = store.observations.find(({ id, sellerId, review, kind }) =>
    id === seller.focusId && sellerId === seller.id && review.status === 'confirmed' && kind === 'missed');
  if (!origin) return null;
  return { observationId: origin.id, criterion: origin.criterion, profile: origin.profile };
}

export function createSellerStore(root) {
  const { read, update } = createJsonStore(root, 'seller-coaching.json', () => ({ sellers: [], observations: [] }));

  return {
    async list() {
      return (await read()).sellers.map(({ id, name }) => ({ id, name }));
    },
    create(name) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
        throw new MemoryError('Informe um nome para o perfil com até 100 caracteres.');
      }
      return update((store) => {
        const seller = { id: randomUUID(), name: name.trim() };
        store.sellers.push(seller);
        return seller;
      });
    },
    async snapshot() {
      const store = await read();
      return store.sellers.map((seller) => ({ id: seller.id, name: seller.name, focus: activeFocus(store, seller) }));
    },
    async get(sellerId) {
      const store = await read();
      const seller = sellerById(store, sellerId);
      const observations = store.observations.filter((item) => item.sellerId === sellerId);
      const counts = new Map();
      for (const { criterion, profile, kind, review, hintShownAt } of observations) {
        if (review.status !== 'confirmed') continue;
        const key = `${profile}:${criterion.id}:${criterion.version}`;
        const count = counts.get(key) ?? { criterion, profile, eligible: 0, demonstrated: 0, withoutReminder: 0 };
        count.eligible++;
        if (kind === 'demonstrated') {
          count.demonstrated++;
          if (!hintShownAt) count.withoutReminder++;
        }
        counts.set(key, count);
      }
      return {
        seller: { id: seller.id, name: seller.name }, focus: activeFocus(store, seller), counts: [...counts.values()],
        observations: observations.filter(({ review }) => review.status !== 'dismissed')
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 16),
      };
    },
    saveSession(sessionId, observations) {
      return update((store) => {
        const previous = new Map(store.observations.filter((item) => item.sessionId === sessionId).map((item) => [item.id, item]));
        const next = observations.map((observation) => {
          const existing = previous.get(observation.id);
          const originalSellerId = observation.sellerId;
          // A review remains valid for the same behaviour, author and quoted version.
          if (existing && existing.originalSellerId === originalSellerId && existing.kind === observation.kind &&
              existing.profile === observation.profile && existing.criterion.id === observation.criterion.id &&
              existing.criterion.version === observation.criterion.version &&
              JSON.stringify(existing.evidence) === JSON.stringify(observation.evidence)) {
            const hintShownAt = existing.sellerId === originalSellerId ? observation.hintShownAt : undefined;
            return { ...observation, originalSellerId, sellerId: existing.sellerId, hintShownAt, review: existing.review };
          }
          return { ...observation, originalSellerId, review: { status: 'pending' } };
        });
        store.observations = [...store.observations.filter((item) => item.sessionId !== sessionId), ...next];
      });
    },
    review({ sellerId, observationId, action, correctedSellerId }) {
      if (!['confirm', 'dismiss', 'reassign'].includes(action)) throw new MemoryError('Escolha uma ação de revisão.');
      return update((store) => {
        sellerById(store, sellerId);
        const observation = observationById(store, sellerId, observationId);
        if (action === 'reassign') {
          const corrected = sellerById(store, correctedSellerId);
          if (corrected.id === sellerId) throw new MemoryError('Selecione o perfil de quem falou.');
          observation.sellerId = corrected.id;
          delete observation.hintShownAt;
          observation.review = { status: 'pending', correctedAt: new Date().toISOString() };
        } else {
          observation.review = { ...observation.review, status: action === 'confirm' ? 'confirmed' : 'dismissed', at: new Date().toISOString() };
        }
      });
    },
    setFocus({ sellerId, observationId }) {
      return update((store) => {
        const seller = sellerById(store, sellerId);
        if (observationId === null) {
          delete seller.focusId;
          return;
        }
        const origin = observationById(store, sellerId, observationId);
        if (origin.review.status !== 'confirmed' || origin.kind !== 'missed') {
          throw new MemoryError('Confirme a observação de ajuste antes de praticá-la.');
        }
        seller.focusId = origin.id;
      });
    },
  };
}
