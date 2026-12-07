import { MEETING_PROFILES, speakerLabel } from '../extension/protocol.js';
import { PRACTICE_SKILLS } from '../extension/practice-skills.js';

const INTERVENTION_MS = 20_000;
const RESPONSE_MS = 60_000;
const opening = /^(?:(?:hoje|agora) (?:vamos|queremos)|(?:esta|essa) e uma reuniao de|(?:o )?objetivo (?:de hoje|desta reuniao) e) (.+)$/;
const profileSignals = [
  ['contract', /^(?:revisar|discutir|validar|apresentar) (?:o )?contrato\b|^revisao de contrato\b/],
  ['demo', /^(?:demonstrar|fazer (?:uma|a) demonstracao|apresentar (?:o produto|a ferramenta|a plataforma)|demonstracao)\b/],
  ['discovery', /^(?:diagnostico|fazer (?:um|o) diagnostico|(?:entender|mapear) (?:(?:o|seu|nosso) cenario|(?:os|seus) processos|(?:as|suas) necessidades))\b/],
  ['prospecting', /^(?:prospeccao|fazer (?:um|o) primeiro contato)\b/],
  ['negotiation', /^(?:negociacao|negociar (?:as condicoes|a proposta|o preco))\b/],
  ['partner', /^(?:parceria|(?:discutir|alinhar|desenhar) (?:a |uma )?parceria|tratar da parceria)\b/],
  ['internal', /^(?:socios|alinhamento interno|alinhar entre os socios|deliberar entre os socios)\b/],
];
const validation = /^(?:(?:sim|certo|entendi)[, ]+)?(?:eu |nos |a gente )?(?:ainda )?(?:vou|vamos|preciso|precisamos|tenho que|temos que) (?:avaliar|validar|alinhar|confirmar|consultar|falar|verificar|checar)\b[^.!?]{0,110}\b(?:internamente|com (?:o |a |os |as )?(?:financeiro|operacoes|juridico|ti|diretoria|gestor|gestora|time|equipe|socio|socios))\b/;
const time = '(?:hoje|amanha|depois de amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|(?:na |nesta |proxima )?semana|dia [0-9]{1,2}|em [0-9]+ dias)';
const datedReturn = new RegExp(`\\b(?:dou (?:um )?retorno|te (?:aviso|respondo)|respondo|volto a falar|nos falamos)\\b[^.!?]{0,38}\\b${time}\\b`);
const asksWhen = /^(?:(?:certo|entendi|combinado|perfeito|ok)[, ]+)?(?:quando|em que dia|qual (?:e )?(?:o )?(?:melhor )?dia)(?: (?:e melhor|seria melhor|pra|para|daria para))?(?: (?:eu|nos|a gente))?(?: (?:posso|podemos|consigo|conseguimos|devo|devemos|vamos))? (?:retomar|retomamos|voltar a falar|voltamos a falar|(?:te )?ligar|ligo|nos falamos|falar de novo|retornar)\b/;
const requestsDate = /^(?:quando|ate quando|em que dia) (?:voce|voces) (?:pode|poderia|podem|consegue|conseguem|vai|vao) (?:me |nos )?(?:(?:dar|mandar) (?:um |o )?retorno|responder|retornar)\b/;
const proposesWhen = new RegExp(`^(?:posso|podemos) (?:retomar|retornar|voltar a falar|(?:te|lhe) ligar|ligar (?:para|pra) voce)\\b[^.!?]{0,42}\\b${time}\\b`);
const movesOn = /^(?:vamos (?:passar para outro (?:assunto|ponto)|mudar de assunto|encerrar)|podemos encerrar|por hoje e isso|encerramos por aqui)\b/;
const negatedOrQuoted = /\b(?:nao vou|nao vamos|nao preciso|nao precisaremos|se eu|se nos|disse que|falou que)\b/;
const rework = /\b(?:retrabalho|refazer|refazendo|refazemos|refazem)\b/;
const timeCost = /\b(?:perd(?:e|o|emos|em|iamos|iam)|gast(?:a|o|amos|am)|consom(?:e|em)|tom(?:a|am)|ocup(?:a|am)|lev(?:a|am))\b/;
const reworkNeed = /\b(?:precis(?:a|o|amos|am)|temos que|tem que) refazer\b/;
const hypotheticalImpact = /\b(?:se|talvez|poderia|nao (?:ha|temos|gasta|gastamos|perde|perdemos|consome)|ninguem)\b/;
const quantity = '(?:[0-9]+(?:[,.][0-9]+)?|meia|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|sessenta)';
const duration = `${quantity} (?:minutos?|horas?|dias?)`;
const frequency = `${quantity} (?:vez|vezes) (?:por|a cada) (?:dia|semana|mes)`;
const measuredTime = new RegExp(`${timeCost.source} (?:(?:cerca de|mais de|ate|em media|aproximadamente) )?${duration}\\b`);
const measuredFrequency = new RegExp(`\\b(?:refazer|refazendo|refazemos|refazem)\\b[^.!?,;]{0,65}\\b${frequency}\\b`);
const shortMeasure = new RegExp(`^(?:(?:sao|da|dao|em media|cerca de|mais ou menos|umas|uns) )*(?:${duration}(?: (?:por|a cada) (?:dia|semana|mes))?|${frequency})[.!;]*$`);
const impactQuestion = /^(?:(?:certo|entendi|perfeito|ok)[, ]+)?(?:quanto tempo|quant[ao]s (?:horas|minutos|dias|vezes)|com que frequencia)\b/;

function reportedRework(words) {
  return rework.test(words) && (timeCost.test(words) || reworkNeed.test(words) || measuredFrequency.test(words)) &&
    !hypotheticalImpact.test(words) && !impactQuestion.test(words);
}

const rules = [
  {
    criterion: PRACTICE_SKILLS['validation-follow-up'].criterion,
    opens: (words) => validation.test(words),
    resolves: (words) => datedReturn.test(words),
    asks: (words) => asksWhen.test(words) || requestsDate.test(words) || proposesWhen.test(words),
  },
  {
    criterion: PRACTICE_SKILLS['rework-impact'].criterion,
    opens: reportedRework,
    resolves: (words) => reportedRework(words) && (measuredTime.test(words) || measuredFrequency.test(words)),
    shortAnswer: (words) => shortMeasure.test(words),
    asks: (words) => impactQuestion.test(words) && rework.test(words) && !hypotheticalImpact.test(words),
  },
];

export function validProfile(value) {
  return typeof value === 'string' && (value === 'auto' || Object.hasOwn(MEETING_PROFILES, value));
}

function interpret(segment) {
  const flags = { signals: new Map() };
  for (const phrase of segment.text.split(/(?<=[.!?;])\s+|\n+/)) {
    const words = phrase.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
    const declarative = !words.endsWith('?') && !negatedOrQuoted.test(words);
    const objective = declarative && opening.exec(words)?.[1];
    if (objective) flags.profile = profileSignals.find(([, rule]) => rule.test(objective))?.[0] ?? flags.profile;
    if (declarative && movesOn.test(words)) flags.movesOn = true;
    for (const { criterion, opens, resolves, shortAnswer, asks } of rules) {
      const cue = declarative && opens(words);
      const resolved = declarative && resolves(words);
      const short = declarative && shortAnswer?.(words);
      const question = asks(words);
      if (!(cue || resolved || short || question)) continue;
      const signal = flags.signals.get(criterion.id) ?? {};
      signal.cue ||= cue;
      signal.resolved ||= resolved;
      signal.short ||= short;
      signal.question ||= question;
      flags.signals.set(criterion.id, signal);
    }
  }
  return flags;
}

function quote(segment, role) {
  return {
    segmentId: segment.id, speakerId: segment.speakerId, label: speakerLabel(segment.speakerId, segment.speakerName),
    role, startMs: segment.startMs, endMs: segment.endMs, text: segment.text,
  };
}

function cardId(chanceId, kind, sellerId) {
  return `${chanceId}:${kind}:${sellerId}`;
}

function intervention(chance, kind, seller, evidence, atMs, arrivedAt) {
  return {
    card: {
      id: cardId(chance.id, kind, seller.id), kind, criterion: chance.criterion,
      seller: { id: seller.id, name: seller.name }, evidence,
    },
    atMs, expiresAt: arrivedAt + INTERVENTION_MS,
  };
}

export function createDevelopment({ sessionId, startedAt, mode, participants, sellers, initialSellerId, onChange }) {
  const catalog = new Map(sellers.map((seller) => [seller.id, seller]));
  const linked = new Map(initialSellerId ? [['local', initialSellerId]] : []);
  const entries = new Map();
  const shown = new Map();
  let latestEnd = 0;
  let live = true;
  let timer;
  let state = { mode, profile: { id: mode === 'auto' ? 'general' : mode }, card: null };
  let signature = JSON.stringify(state);

  function audience() {
    const sellerRoles = participants.list().filter(({ role }) => role === 'seller');
    return sellerRoles.length === 1 ? catalog.get(linked.get(sellerRoles[0].id)) : undefined;
  }

  function assess() {
    let profile = { id: mode === 'auto' ? 'general' : mode };
    let reinforcement;
    const chances = new Map();
    const observations = new Map();
    const ordered = [...entries.values()].sort((a, b) => a.segment.startMs - b.segment.startMs || a.segment.endMs - b.segment.endMs);

    for (const { segment, flags, arrivedAt } of ordered) {
      const role = participants.roleOf(segment.speakerId);
      if (!['seller', 'interlocutor', 'team'].includes(role)) continue;
      if (mode === 'auto' && flags.profile && flags.profile !== profile.id) {
        profile = { id: flags.profile, evidence: quote(segment, role) };
        chances.clear();
        reinforcement = undefined;
      }
      if (profile.id !== 'discovery') continue;
      const seller = role === 'seller' ? catalog.get(linked.get(segment.speakerId)) : undefined;

      for (const { criterion } of rules) {
        let chance = chances.get(criterion.id);
        if (chance && segment.startMs - chance.evidence.endMs > RESPONSE_MS) {
          chances.delete(criterion.id);
          chance = undefined;
        }
        const signal = flags.signals.get(criterion.id);
        if (role === 'interlocutor') {
          const hasAnswer = signal?.resolved || (signal?.short && (signal.cue || chance?.evidence.speakerId === segment.speakerId));
          if (hasAnswer) {
            if (chance) observations.delete(chance.id);
            chances.delete(criterion.id);
          } else if (signal?.cue && (!chance || chance.closed)) {
            chances.set(criterion.id, { id: `${sessionId}:${criterion.id}:${segment.id}`, criterion, evidence: quote(segment, role), arrivedAt, closed: false });
            reinforcement = undefined;
          }
          continue;
        }
        if (role !== 'seller' || !chance || segment.startMs < chance.evidence.endMs || (!signal?.question && !flags.movesOn)) continue;
        const kind = signal?.question ? 'demonstrated' : 'missed';
        if (seller && (kind === 'demonstrated' || !chance.closed)) {
          const evidence = [chance.evidence, quote(segment, role)];
          const hint = shown.get(cardId(chance.id, 'reminder', seller.id));
          const hintShownAt = hint?.at <= arrivedAt ? hint.shownAt : undefined;
          observations.set(chance.id, { id: chance.id, sessionId, startedAt, profile: profile.id, criterion, sellerId: seller.id, kind, evidence, hintShownAt });
          if (kind === 'demonstrated') reinforcement = intervention(chance, 'reinforcement', seller, evidence, segment.endMs, arrivedAt);
        }
        if (kind === 'demonstrated') {
          if (!seller) observations.delete(chance.id);
          chances.delete(criterion.id);
        } else {
          chance.closed = true;
        }
      }
    }
    const seller = audience();
    const focus = seller?.focus;
    const chance = chances.get(focus?.criterion.id);
    const reminder = chance && !chance.closed && focus.profile === profile.id && focus.criterion.version === chance.criterion.version
      ? intervention(chance, 'reminder', seller, [chance.evidence], chance.evidence.endMs, chance.arrivedAt) : null;
    return { profile, reminder, reinforcement, observations: [...observations.values()] };
  }

  function refresh() {
    if (!live) return;
    const { profile, reminder, reinforcement } = assess();
    const liveCard = [reminder, reinforcement].find((candidate) => candidate &&
      latestEnd - candidate.atMs < INTERVENTION_MS && Date.now() < candidate.expiresAt);
    const next = { mode, profile, card: liveCard?.card ?? null };
    const currentSignature = JSON.stringify(next);
    if (signature === currentSignature) return;
    signature = currentSignature;
    state = next;
    clearTimeout(timer);
    if (liveCard) {
      timer = setTimeout(refresh, liveCard.expiresAt - Date.now());
      timer.unref();
    }
    onChange(state);
  }

  return {
    get state() { return state; },
    get sellerList() { return sellers.map(({ id, name }) => ({ id, name })); },
    sellerOf(speakerId) { return linked.get(speakerId); },
    setSeller(speakerId, sellerId) {
      if (participants.roleOf(speakerId) !== 'seller') return false;
      if (sellerId === null) linked.delete(speakerId);
      else {
        if (!catalog.has(sellerId) || [...linked].some(([other, id]) => other !== speakerId && id === sellerId)) return false;
        linked.set(speakerId, sellerId);
      }
      refresh();
      return true;
    },
    clearSeller(speakerId) { linked.delete(speakerId); },
    setMode(value) {
      if (!validProfile(value)) return false;
      mode = value;
      refresh();
      return true;
    },
    add(segment) {
      latestEnd = Math.max(latestEnd, segment.endMs);
      const flags = interpret(segment);
      const previous = entries.get(segment.id);
      if (flags.profile || flags.movesOn || flags.signals.size) {
        entries.set(segment.id, { segment, flags, arrivedAt: previous?.arrivedAt ?? Date.now() });
        refresh();
      } else if (entries.delete(segment.id) || state.card) refresh();
    },
    shown(id) {
      if (state.card?.id !== id || shown.has(id)) return;
      const at = Date.now();
      shown.set(id, { id, kind: state.card.kind, sellerId: state.card.seller.id, at, shownAt: new Date(at).toISOString() });
    },
    refresh,
    stop() {
      live = false;
      clearTimeout(timer);
    },
    archive(allowMissed) {
      const { profile, observations } = assess();
      return {
        profile, mode, observations: allowMissed ? observations : observations.filter(({ kind }) => kind === 'demonstrated'),
        shown: [...shown.values()].map(({ at, ...entry }) => entry),
      };
    },
  };
}
