import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class MemoryError extends Error {}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const commonWords = new Set('para como voce voces eles elas deles delas com por esta este isso isto esse essa sido sobre vamos muito pode poder tudo cada sobre tenho nosso nossa seus suas mais menos aqui agora'.split(' '));

function text(value, max, field, required = false) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new MemoryError(`Confira o campo ${field}. Limite de ${max} caracteres.`);
  }
  return value.trim();
}

function opportunityById(store, id) {
  const opportunity = store.opportunities.find((item) => item.id === id);
  if (!opportunity) throw new MemoryError('Oportunidade não encontrada. Escolha uma oportunidade cadastrada.');
  return opportunity;
}

function sourcesFromText(value, kind, label) {
  const sections = value.split(/\n\s*\n/).flatMap((section) => section.match(/[\s\S]{1,380}/g) ?? [])
    .map((section) => section.trim()).filter(Boolean);
  return sections.map((text, index) => ({ id: `${kind}-${index + 1}`, kind, label, text }));
}

function words(value) {
  return new Set((value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    .filter((word) => !commonWords.has(word)));
}

export function relevantSources(sources, query) {
  const keywords = words(query);
  const ranked = sources.map((source) => ({
    source,
    score: [...words(source.text)].filter((word) => keywords.has(word)).length,
  })).sort((left, right) => right.score - left.score);
  const customer = ranked.filter(({ source }) => source.kind !== 'playbook').slice(0, 2);
  const playbook = ranked.filter(({ source, score }) => source.kind === 'playbook' && (score > 0 || !keywords.size)).slice(0, 2);
  return [...customer, ...playbook].map(({ source }) => source);
}

export function createMemoryStore(root) {
  const filename = join(root, 'memory.json');
  let writes = Promise.resolve();

  async function read() {
    try {
      return JSON.parse(await readFile(filename, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { playbook: '', opportunities: [] };
    }
  }

  function update(change) {
    const result = writes.then(async () => {
      const store = await read();
      const returned = await change(store);
      await mkdir(root, { recursive: true, mode: 0o700 });
      await writeFile(`${filename}.tmp`, JSON.stringify(store, null, 2), { mode: 0o600 });
      await rename(`${filename}.tmp`, filename);
      return returned;
    });
    writes = result.catch(() => {});
    return result;
  }

  return {
    async list() {
      const store = await read();
      return { playbook: store.playbook, opportunities: store.opportunities.map(({ id, name }) => ({ id, name })) };
    },
    async get(id) {
      const opportunity = opportunityById(await read(), id);
      return { ...opportunity, history: opportunity.history.slice(-8).reverse() };
    },
    savePlaybook(value) {
      const playbook = text(value, 12_000, 'playbook');
      return update((store) => { store.playbook = playbook; });
    },
    saveOpportunity({ id, name: value, context: notes }) {
      const name = text(value, 100, 'nome da oportunidade', true);
      const context = text(notes, 6_000, 'contexto da oportunidade');
      return update((store) => {
        if (id) {
          const opportunity = opportunityById(store, id);
          Object.assign(opportunity, { name, context });
          return { id, name };
        }
        const existing = store.opportunities.find((item) => item.name === name && item.context === context);
        if (existing) return { id: existing.id, name };
        const opportunity = { id: randomUUID(), name, context, history: [] };
        store.opportunities.push(opportunity);
        return { id: opportunity.id, name };
      });
    },
    async snapshot(id) {
      const store = await read();
      const opportunity = id ? opportunityById(store, id) : null;
      const history = (opportunity?.history ?? []).slice(-30).reverse().map((note) => ({
        id: `note-${note.id}`, kind: 'history', label: 'Nota revisada de reunião anterior', text: note.text,
        sessionId: note.sessionId, startMs: note.startMs, segmentId: note.segmentId,
      }));
      return {
        opportunity: opportunity ? { id: opportunity.id, name: opportunity.name } : null,
        sources: [
          ...history,
          ...sourcesFromText(opportunity?.context ?? '', 'briefing', 'Contexto da oportunidade'),
          ...sourcesFromText(store.playbook, 'playbook', 'Playbook de vendas'),
        ],
      };
    },
    saveNote({ opportunityId, sessionId, segmentId, text: value }) {
      const note = text(value, 500, 'nota revisada', true);
      if (typeof sessionId !== 'string' || !uuid.test(sessionId) || typeof segmentId !== 'string') {
        throw new MemoryError('Selecione uma fala da reunião para vincular à nota.');
      }
      return update(async (store) => {
        const opportunity = opportunityById(store, opportunityId);
        const directory = join(root, sessionId);
        let metadata;
        let transcript;
        try {
          metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
          if (metadata.opportunity?.id !== opportunityId || !['completed', 'interrupted'].includes(metadata.status)) {
            throw new MemoryError('A sessão concluída deve pertencer à oportunidade selecionada.');
          }
          transcript = JSON.parse(await readFile(join(directory, 'transcript.json'), 'utf8'));
        } catch (error) {
          if (error.code === 'ENOENT') throw new MemoryError('A gravação ou a transcrição da sessão ainda não está disponível.');
          throw error;
        }
        const segment = transcript.segments.find((item) => item.id === segmentId && item.final);
        if (!segment) throw new MemoryError('A fala não pertence à transcrição final dessa sessão.');
        const existing = opportunity.history.find((item) => item.sessionId === sessionId && item.segmentId === segmentId && item.text === note);
        if (existing) return existing;
        const entry = { id: randomUUID(), text: note, sessionId, segmentId, startMs: segment.startMs, savedAt: new Date().toISOString() };
        opportunity.history.push(entry);
        return entry;
      });
    },
  };
}
