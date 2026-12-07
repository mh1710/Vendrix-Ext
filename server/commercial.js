import { speakerLabel } from '../extension/protocol.js';

const pilot = /\bpiloto\b/;
const candidate = /\b(?:piloto|aprova\w*|avali\w*|lista|comeca\w*|inicia\w*)\b/;
const approvalCondition = /\b(?:aprovar|aprove|aprovacao|validar|valide|liberar|libere|der o ok)\b/;
const accepted = /^(?:sim[, ]+)?(?:(?:nos )?(?:aprovamos|aprovei)(?: (?:o|esse|este) piloto)?|o piloto (?:foi|esta) aprovado)$/;
const notApproved = /^(?:(?:nos )?(?:ainda )?nao (?:aprovamos|aprovei)(?: (?:o|esse|este) piloto)?|o piloto (?:ainda )?nao (?:foi|esta) aprovado)$/;
const evaluation = /^(?:eu |nos )?(?:ainda )?(?:preciso|precisamos|tenho que|temos que) (?:avaliar|analisar|validar|revisar)(?: (?:o|esse|este) piloto)?(?: com (?:a |o )?[\w ]+)?$/;
const start = /^(?:sim[, ]+)?(podemos|conseguimos|vamos|sugiro|proponho|confirmo que vamos|confirmamos que vamos) (?:comecar|iniciar)(?: (?:o|esse|este) piloto)?$/;
const sendList = /^(?:eu )?(?:envio|vou enviar|mando|vou mandar) a lista(?: do piloto)?$/;
const deadline = /\s((?:depois de amanhã|amanhã|hoje)|(?:(?:na|nesta) )?(?:segunda|terça|quarta|quinta|sexta)(?:-feira)?|(?:(?:no|neste) )?(?:sábado|domingo))$/iu;
const condition = /^((?:se|caso) .+?)(?:,\s*|\s+(?=(?:podemos|conseguimos|vamos) ))(.+)$/iu;
const CONTEXT_MS = 60_000;
const COMMITMENT_MS = 15_000;

function normalized(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function mentionsCommercialDecision(text) {
  return /\b(?:aprov\w*|aceitou|aceitamos|aceite|sinal verde|fechad[oa]s?|ficou (?:combinad[oa]|confirmad[oa])|se comprometeu|envi\w* a lista|inici\w* o piloto|comec\w* o piloto)\b/.test(normalized(text));
}

export function meetingCalendar(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 80) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}

function stepDue(expression, atMs, calendar) {
  if (!expression) return null;
  const offset = { hoje: 0, amanha: 1, 'depois de amanha': 2 }[normalized(expression)];
  if (offset === undefined || !calendar || !Number.isFinite(atMs)) return { expression };
  const parts = Object.fromEntries(calendar.formatToParts(atMs).map(({ type, value }) => [type, value]));
  const date = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + offset));
  return { expression, date: date.toISOString().slice(0, 10) };
}

function actionWords(sentence) {
  const date = deadline.exec(sentence);
  return { words: normalized(date ? sentence.slice(0, date.index) : sentence), date: date?.[1] };
}

function derive(entries, { sessionId, startedAt, previous, roleOf, originMs, calendar }) {
  let approval = previous?.approval ?? null;
  let nextStep = previous?.nextStep ?? null;
  let pilotAt = -Infinity;
  const sources = new Set();

  for (const { segment, sentences, revisedPilot } of entries) {
    const { id, speakerId, speakerName, startMs, text } = segment;
    const role = roleOf(speakerId);
    if (!['seller', 'interlocutor', 'team'].includes(role)) continue;
    const label = speakerLabel(speakerId, speakerName);
    const evidence = { sessionId, startedAt, segmentId: id, speakerId, label, role, startMs, text };
    const buyer = role === 'interlocutor';
    let namedPilot = false;

    for (const sentence of sentences) {
      const words = normalized(sentence);
      const explicitPilot = pilot.test(words);
      namedPilot ||= explicitPilot;
      if (explicitPilot) pilotAt = startMs;
      if (role === 'team') continue;
      const inContext = startMs - pilotAt <= CONTEXT_MS;
      const question = sentence.endsWith('?');
      const conditional = condition.exec(sentence.replace(/\?$/, ''));
      const action = actionWords(conditional?.[2] ?? sentence.replace(/\?$/, ''));
      const startAction = start.exec(action.words);
      const due = () => stepDue(action.date, originMs() + startMs, calendar);

      if (conditional && approvalCondition.test(normalized(conditional[1])) && (inContext || (startAction && action.date))) {
        if (!question && buyer) {
          approval = { status: 'conditional', condition: conditional[1], evidence };
          nextStep = startAction ? { status: 'conditional', action: inContext ? 'Iniciar o piloto' : 'Iniciar', due: due(), owner: null, evidence } : null;
          sources.add(id);
        }
        continue;
      }

      if (buyer && !question) {
        const pending = (inContext && evaluation.test(words)) || ((inContext || revisedPilot) && notApproved.test(words));
        if (pending) {
          approval = { status: 'pending', evidence };
          nextStep = nextStep?.status === 'proposed' ? nextStep : null;
          sources.add(id);
          continue;
        }
        if (namedPilot && accepted.test(words)) {
          approval = { status: 'accepted', evidence };
          sources.add(id);
          continue;
        }
      }

      if (!inContext) continue;
      const recentAcceptance = approval?.status === 'accepted' && approval.evidence.sessionId === sessionId &&
        approval.evidence.speakerId === speakerId && startMs - approval.evidence.startMs <= COMMITMENT_MS;
      if (!question && (namedPilot || recentAcceptance) && sendList.test(action.words)) {
        nextStep = { status: 'committed', action: 'Enviar a lista', owner: { speakerId, label }, due: due(), evidence };
        sources.add(id);
      } else if (startAction && (explicitPilot || action.date)) {
        const intent = startAction[1];
        const committed = buyer && !question && (intent.startsWith('confirm') || (intent === 'vamos' && approval?.status === 'accepted'));
        if (committed || nextStep?.status !== 'committed') {
          nextStep = { status: committed ? 'committed' : 'proposed', action: 'Iniciar o piloto', owner: null, due: due(), evidence };
          sources.add(id);
        }
      }
    }
  }
  return { commercial: approval || nextStep ? { approval, nextStep } : null, sources };
}

export function createCommercialTracker({ onChange, ...context }) {
  const entries = new Map();
  let commercial = context.previous ?? null;
  let signature = JSON.stringify(commercial);
  let sources = new Set();

  function refresh() {
    const next = derive([...entries.values()].sort((a, b) => a.segment.startMs - b.segment.startMs || a.segment.endMs - b.segment.endMs), context);
    sources = next.sources;
    const nextSignature = JSON.stringify(next.commercial);
    if (signature === nextSignature) return;
    signature = nextSignature;
    commercial = next.commercial;
    onChange(commercial);
  }

  return {
    get state() { return commercial; },
    uses(segmentId) { return sources.has(segmentId); },
    add(segment) {
      const words = normalized(segment.text);
      const previous = entries.get(segment.id);
      if (!candidate.test(words)) {
        if (entries.delete(segment.id)) refresh();
        return;
      }
      const sentences = segment.text.split(/(?<=[.!?;])\s+|\n+/).map((line) => line.trim().replace(/[.!;]+$/, '')).filter(Boolean);
      entries.set(segment.id, {
        segment, sentences, mentionsPilot: pilot.test(words), revisedPilot: previous?.mentionsPilot || previous?.revisedPilot,
      });
      refresh();
    },
    refresh,
  };
}
