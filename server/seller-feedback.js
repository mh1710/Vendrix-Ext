import { speakerLabel } from '../extension/protocol.js';

const topics = [
  {
    cue: /\b(prazo|cronograma|data limite)\b/,
    question: /^(qual (e )?(o )?prazo|qual (e )?(a )?data|ate quando|que dia)\b/,
    affirmation: 'Você perguntou pelo prazo. A resposta pode esclarecer a data que precisa ser cumprida.',
    correction: 'Retome a questão do prazo e pergunte qual data precisa ser cumprida.',
  },
  {
    cue: /\b(orcamento|verba|preco|custo|investimento)\b/,
    question: /^(qual (e )?(o )?orcamento|qual (e )?(a )?faixa|quanto (podem|pretendem) investir)\b/,
    affirmation: 'Você perguntou pelo orçamento. A resposta ajuda a avaliar quais opções cabem na faixa do cliente.',
    correction: 'Retome a questão do orçamento e confirme a faixa disponível antes de sugerir uma opção.',
  },
  {
    cue: /\b(decisao|decide|diretoria|decisor|aprovacao|aprova|validacao|valida)\b/,
    question: /^quem (e que )?(decide|aprova|valida|da o aceite|precisa (aprovar|validar))\b/,
    affirmation: 'Você perguntou quem decide. Isso ajuda a identificar quem precisa participar do próximo passo.',
    correction: 'Retome a questão da aprovação e pergunte quem precisa participar da decisão.',
  },
];

const concern = /\b(me preocupa|nos preocupa|tenho (receio|uma duvida)|temos (receio|uma duvida)|nao sabemos|preciso entender)\b/;
const negatedConcern = /\bnao ((me|nos) preocupa|(tenho|temos) (receio|uma duvida)|preciso entender)\b/;
const changeOfSubject = /^(mudando de assunto|vamos (mudar de assunto|falar de outra coisa|(passar )?para outro (assunto|ponto)))\b/;
const acknowledgment = /^(certo|entendi|ok|perfeito) /;
const MAX_REPLY_GAP_MS = 20_000;

function normalize(value = '') {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function evidence({ id, speakerId, speakerName, startMs, endMs, text, track }) {
  return { id, kind: 'transcript', label: speakerLabel(speakerId, speakerName), startMs, endMs, text, track };
}

export function createSellerFeedback(roleOf) {
  const issued = new Set();

  return {
    suggest(recent) {
      const [seller, cue] = recent.toSorted((left, right) => right.startMs - left.startMs || right.endMs - left.endMs);
      if (!seller || !cue || roleOf(seller.speakerId) !== 'seller' || roleOf(cue.speakerId) !== 'interlocutor') return null;
      const gap = seller.startMs - cue.endMs;
      if (gap < 0 || gap > MAX_REPLY_GAP_MS) return null;

      const context = normalize(cue.text);
      const openIssue = !negatedConcern.test(context) && (cue.text.includes('?') || concern.test(context));
      if (!openIssue) return null;
      const relevant = topics.filter(({ cue }) => cue.test(context));
      if (!relevant.length) return null;
      const reply = seller.text.split(/[.!?]+/).map((sentence) => normalize(sentence).replace(acknowledgment, ''));
      let topic = relevant.find(({ question }) => reply.some((sentence) => question.test(sentence)));
      let kind = 'affirmation';
      if (!topic) {
        if (!changeOfSubject.test(reply[0])) return null;
        topic = relevant[0];
        kind = 'correction';
      }
      const key = `${cue.id}:${seller.speakerId}:${kind}`;
      if (issued.has(key)) return null;
      issued.add(key);
      return {
        atMs: seller.endMs,
        suggestion: {
          kind, text: topic[kind], evidence: [evidence(cue), evidence(seller)],
          target: { id: seller.speakerId, label: speakerLabel(seller.speakerId, seller.speakerName) },
        },
      };
    },
  };
}
