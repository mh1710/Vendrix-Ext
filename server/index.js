import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AUDIO_PACKET, BYTES_PER_FRAME, MAX_VIDEO_CHUNK_BYTES, MEET_ROOM_PATH, PROTOCOL_VERSION, SAMPLES_PER_BLOCK, SEQUENCE_BYTES, SESSION_MODES, VIDEO_PACKET } from '../extension/protocol.js';
import { createArchive, createRecording } from './recording.js';
import { openDeepgramTrack } from './deepgram.js';
import { AttendeeError, createAttendeeClient } from './attendee.js';
import { createAttendeeMeeting } from './attendee-session.js';
import { summarizeMeeting } from './summary.js';
import { createTextModel } from './models.js';
import { createMemoryStore, MemoryError } from './memory.js';
import { createCoaching } from './coaching.js';
import { createParticipants } from './participants.js';
import { createSpeechSignals } from './signals.js';
import { createCommercialTracker, meetingCalendar, mentionsCommercialDecision } from './commercial.js';
import { createDevelopment, validProfile } from './development.js';
import { createSellerStore } from './seller-store.js';
import { createPortal } from './portal.js';
import { createRagClient } from './rag-client.js';
import { createLiveLibrary } from './live-library.js';

const DEFAULT_DIRECTORY = fileURLToPath(new URL('../recordings', import.meta.url));
const MAX_BLOCK_BYTES = SEQUENCE_BYTES + SAMPLES_PER_BLOCK * BYTES_PER_FRAME;
const MAX_QUEUE_BYTES = 4 * 1024 * 1024;
const MAX_DURATION_MS = 2 * 60 * 60 * 1000;
const END_REASONS = new Set(['manual', 'backpressure', 'tab-changed', 'track-ended', 'audio-error', 'video-error', 'flush-timeout']);
const extensionIdPattern = /^[a-p]{32}$/;

class ProtocolError extends Error {}

function send(socket, type, fields = {}) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...fields }));
}

function decode(json) {
  try {
    return JSON.parse(json.toString());
  } catch {
    throw new ProtocolError('Mensagem inválida no canal de controle.');
  }
}

function splitPcm(stereo) {
  const mic = Buffer.allocUnsafe(stereo.length / 2);
  const meet = Buffer.allocUnsafe(stereo.length / 2);
  for (let offset = 0; offset < stereo.length; offset += BYTES_PER_FRAME) {
    mic.writeInt16LE(stereo.readInt16LE(offset), offset / 2);
    meet.writeInt16LE(stereo.readInt16LE(offset + 2), offset / 2);
  }
  return { mic, meet };
}

function serveMemory(socket, memory, sellers) {
  const timer = setTimeout(() => socket.terminate(), 5_000);
  socket.on('error', () => {});
  socket.once('close', () => clearTimeout(timer));
  socket.once('message', async (data, isBinary) => {
    try {
      if (!memory) throw new MemoryError('Defina VENDRIX_EXTENSION_ID no servidor para habilitar a memória comercial.');
      if (isBinary) throw new ProtocolError('A memória recebe apenas mensagens JSON.');
      const message = decode(data);
      let result;
      switch (message?.type) {
        case 'memory.list': result = await memory.list(); break;
        case 'memory.get': result = await memory.get(message.id); break;
        case 'memory.savePlaybook': await memory.savePlaybook(message.playbook); break;
        case 'memory.saveOpportunity': result = await memory.saveOpportunity(message); break;
        case 'memory.saveNote': result = await memory.saveNote(message); break;
        case 'seller.list': result = await sellers.list(); break;
        case 'seller.create': result = await sellers.create(message.name); break;
        case 'seller.get': result = await sellers.get(message.sellerId); break;
        case 'seller.review': await sellers.review(message); break;
        case 'seller.focus': await sellers.setFocus(message); break;
        default: throw new ProtocolError('Comando de memória inválido.');
      }
      send(socket, 'memory.result', { result });
    } catch (error) {
      const expected = error instanceof MemoryError || error instanceof ProtocolError;
      if (!expected) console.error(`Falha na memória comercial (${error.code ?? error.name}).`);
      send(socket, 'memory.error', { message: expected ? error.message : 'Não foi possível acessar a memória comercial.' });
    } finally {
      clearTimeout(timer);
      socket.close();
    }
  });
}

function serveSession(socket, config, release) {
  let session;
  let sealed = false;
  let finished = false;
  let queuedBytes = 0;
  let queue = Promise.resolve();
  let videoQueuedBytes = 0;
  let videoQueue = Promise.resolve();
  let videoStarted = false;
  let videoFailed = false;
  let timer = setTimeout(() => scheduleEnd('idle-timeout', 'A extensão não abriu a sessão a tempo.'), 8_000);

  async function start(message) {
    if (message?.type !== 'session.start' || ![1, PROTOCOL_VERSION].includes(message.version) || message.consentConfirmed !== true) {
      throw new ProtocolError('Confirmação de gravação ou versão da extensão inválida.');
    }
    const captureMode = message.captureMode ?? 'browser';
    if (captureMode !== 'browser' && captureMode !== 'attendee') throw new ProtocolError('Origem de captura inválida.');
    const legacy = message.sessionMode === undefined;
    const sessionMode = legacy ? 'analysis' : message.sessionMode;
    if (!SESSION_MODES.includes(sessionMode)) throw new ProtocolError('Selecione um modo da Vendrix.');
    const usesAttendee = captureMode === 'attendee';
    if (usesAttendee) {
      if (!config.attendee) throw new ProtocolError('Configure ATTENDEE_API_KEY no servidor para usar o bot.');
      if (message.version !== PROTOCOL_VERSION || typeof message.meetingPath !== 'string' || !MEET_ROOM_PATH.test(message.meetingPath)) {
        throw new ProtocolError('Selecione uma reunião válida do Google Meet para o bot.');
      }
    }
    const transcriptionEnabled = sessionMode !== 'recording' && Boolean(usesAttendee || config.createTranscriber);
    if (!legacy && sessionMode !== 'recording' && !transcriptionEnabled) {
      throw new ProtocolError('Configure DEEPGRAM_API_KEY no servidor para usar transcrição pela aba do Chrome.');
    }
    const analysisEnabled = sessionMode === 'analysis';
    const managedParticipants = analysisEnabled && !legacy;
    const opportunityId = analysisEnabled ? message.opportunityId : undefined;
    if (opportunityId != null && (!config.memory || typeof opportunityId !== 'string' || !opportunityId)) {
      throw new ProtocolError('Selecione uma oportunidade cadastrada na memória comercial.');
    }
    const profileMode = managedParticipants ? (message.meetingProfile ?? 'auto') : undefined;
    if (managedParticipants && !validProfile(profileMode)) throw new ProtocolError('Selecione um tipo de reunião válido.');
    const sellerId = managedParticipants ? message.sellerId : undefined;
    clearTimeout(timer);
    const [memory, sellerProfiles] = await Promise.all([
      analysisEnabled && config.memory ? config.memory.snapshot(opportunityId) : { opportunity: null, sources: [] },
      managedParticipants && config.sellers ? config.sellers.snapshot().catch((error) => {
        console.error(`Falha ao carregar perfis de vendedor (${error.code ?? error.name}).`);
        send(socket, 'session.warning', { message: 'Os perfis de vendedor estão indisponíveis nesta sessão.' });
        return [];
      }) : [],
    ]);
    if (sellerId != null && !sellerProfiles.some(({ id }) => id === sellerId)) {
      throw new MemoryError('Selecione um perfil de vendedor cadastrado nesta instalação.');
    }
    if (sealed) return;
    const sessionId = randomUUID();
    const recording = await (usesAttendee ? createArchive : createRecording)(config.recordingsDir, sessionId);
    const calendar = managedParticipants ? meetingCalendar(message.timeZone) : null;
    session = {
      sessionId, captureMode, sessionMode, legacy, transcriptionEnabled, managedParticipants,
      version: message.version, startedAt: new Date().toISOString(), nextSequence: 0, lastProgressMs: 0, recording,
      segments: [], transcribers: {}, trackFailures: {}, shortBlock: false,
      opportunity: memory.opportunity, signals: analysisEnabled && !usesAttendee ? createSpeechSignals() : null,
    };
    const { startedAt, opportunity } = session;
    const coachingLocal = analysisEnabled && transcriptionEnabled && (managedParticipants || !usesAttendee || Boolean(config.sellerName));
    if (analysisEnabled && transcriptionEnabled && (coachingLocal || config.model)) {
      session.participants = createParticipants({ captureMode, sellerName: config.sellerName, managed: managedParticipants });
      if (managedParticipants) {
        if (config.rag) session.library = createLiveLibrary({
          rag: config.rag, opportunityId: opportunity?.id, roleOf: session.participants.roleOf,
          onChange: (material) => send(socket, 'session.material', { material }),
        });
        if (config.sellers) {
          session.development = createDevelopment({
            sessionId, startedAt, mode: profileMode, participants: session.participants, sellers: sellerProfiles,
            initialSellerId: usesAttendee ? undefined : sellerId,
            onChange: (development) => send(socket, 'session.development', { development }),
          });
        }
        session.commercial = createCommercialTracker({
          sessionId, startedAt, calendar, previous: memory.commercial, roleOf: session.participants.roleOf,
          originMs: () => usesAttendee ? session.attendee?.startedAtMs : Date.parse(startedAt),
          onChange: (commercial) => send(socket, 'session.commercial', { commercial }),
        });
      }
      session.coaching = createCoaching({
        model: config.model, memory, participants: session.participants,
        getAudioState: usesAttendee || managedParticipants ? undefined : () => {
          const atMs = recording.durationMs;
          return { atMs, signals: session.signals.snapshot(atMs) };
        },
        allowSuggestion: session.commercial ? ({ text, evidence }) => !mentionsCommercialDecision(text) &&
          !evidence.some(({ kind, id }) => kind === 'transcript' && session.commercial.uses(id)) : undefined,
        getDocumentSources: session.library?.sourcesFor,
        onAnalysis: (analysis) => send(socket, 'coaching.analysis', { analysis }),
        onIssue: (message) => send(socket, 'coaching.warning', { message }),
      });
    }
    const metadata = {
      sessionId, captureMode, sessionMode, startedAt, opportunity, consentConfirmed: true,
      status: usesAttendee ? 'starting' : 'recording',
    };
    if (usesAttendee) {
      session.attendee = createAttendeeMeeting({
        client: config.attendee, meetingPath: message.meetingPath, sessionId, archive: recording, transcriptionEnabled,
        onState: (state) => send(socket, 'attendee.state', { state }),
        onProgress: (durationMs) => send(socket, 'session.progress', { durationMs }),
        onSegment: publishSegment,
        onWarning: (message) => send(socket, 'session.warning', { message }),
        onEnd: scheduleEnd,
      });
    }
    await recording.writeArtifact('metadata.json', JSON.stringify(metadata, null, 2));
    let botState;
    if (usesAttendee) {
      if (sealed) return;
      const bot = await session.attendee.open();
      botState = bot.state;
      await recording.writeArtifact('metadata.json', JSON.stringify({ ...metadata, bot }, null, 2));
    } else if (transcriptionEnabled) {
      for (const track of ['mic', 'meet']) {
        session.transcribers[track] = config.createTranscriber({
          track,
          onSegment(segment) {
            const id = segment.final ? `${track}-${session.segments.length}` : `${track}-partial`;
            const entry = { ...segment, id };
            if (entry.final) {
              session.segments.push(entry);
              session.signals?.segment(entry);
            }
            publishSegment(entry);
          },
          onIssue(message) {
            session.trackFailures[track] = message;
            send(socket, 'session.warning', {
              message: `${track === 'mic' ? 'Microfone' : 'Áudio da aba'}: ${message} A gravação continua.`,
            });
          },
        });
      }
    }
    if (sealed) return;
    send(socket, 'session.ready', {
      sessionId, opportunity, captureMode, sessionMode, botState, transcription: transcriptionEnabled ? 'enabled' : 'disabled',
      participants: managedParticipants ? participantList() : undefined,
      commercial: session.commercial?.state,
      development: session.development?.state, sellers: session.development?.sellerList,
      coachingLocal, coachingProvider: session.coaching && config.model ? config.model.label : null,
    });
    if (usesAttendee) session.attendee.start();
    else resetIdleTimeout();
  }

  function participantList() {
    return session.participants.list().map((person) => ({ ...person, sellerId: session.development?.sellerOf(person.id) }));
  }

  function publishSegment(segment, revised = false) {
    const participants = session.participants;
    if (segment.final && participants?.observe(segment) && session.managedParticipants) {
      send(socket, 'session.participants', { participants: participantList() });
    }
    const replacesEvidence = revised && Boolean(session.commercial);
    if (replacesEvidence) session.coaching.reviseSegment(segment.id);
    send(socket, 'transcript.segment', { segment, revised: replacesEvidence || undefined });
    if (segment.final) {
      session.commercial?.add(segment);
      session.coaching?.add(segment);
      session.development?.add(segment);
      session.library?.add(segment);
    }
  }

  function setParticipantRole({ speakerId, role }) {
    const participants = session.participants;
    const previous = participants?.roleOf(speakerId);
    if (!participants?.setRole(speakerId, role)) {
      send(socket, 'session.participantError', { message: 'Não foi possível alterar o papel. Confira a lista de participantes.' });
      return;
    }
    if (role === previous) return;
    if (role !== 'seller') session.development?.clearSeller(speakerId);
    send(socket, 'session.participants', { participants: participantList(), rolesChanged: true });
    session.coaching.rolesChanged();
    session.commercial?.refresh();
    session.development?.refresh();
    session.library?.refresh();
  }

  function setParticipantSeller({ speakerId, sellerId }) {
    if (!session.development?.setSeller(speakerId, sellerId)) {
      send(socket, 'session.participantError', { message: 'Escolha um perfil disponível para a voz de um vendedor.' });
      return;
    }
    send(socket, 'session.participants', { participants: participantList() });
  }

  function resetIdleTimeout() {
    clearTimeout(timer);
    timer = setTimeout(() => scheduleEnd('idle-timeout', 'O servidor parou de receber áudio da extensão.'), 15_000);
  }

  async function receiveMedia(data) {
    if (!session) throw new ProtocolError('Abra a sessão antes de enviar mídia.');
    if (session.captureMode === 'attendee') throw new ProtocolError('A mídia desta sessão é capturada pelo Attendee.');
    if (session.version === 1) return receiveAudio(data);
    const payload = data.subarray(1);
    if (data[0] === AUDIO_PACKET) return receiveAudio(payload);
    if (data[0] !== VIDEO_PACKET || payload.length === 0 || payload.length > MAX_VIDEO_CHUNK_BYTES) {
      throw new ProtocolError('O bloco de mídia chegou em formato inválido.');
    }
    if (!videoStarted && (payload.length < 4 || payload.readUInt32BE(0) !== 0x1a45dfa3)) {
      throw new ProtocolError('O fluxo de vídeo chegou sem o cabeçalho WebM.');
    }
    videoStarted = true;
    queueVideo(payload);
  }

  function queueVideo(payload) {
    const bytes = payload.length + 1;
    videoQueuedBytes += bytes;
    videoQueue = videoQueue.then(async () => {
      if (!videoFailed) await session.recording.appendVideo(payload);
    }).catch((error) => {
      videoFailed = true;
      console.error(`Falha ao gravar o vídeo (${error.code ?? error.name}).`);
      scheduleEnd('server-error');
    }).finally(() => {
      videoQueuedBytes -= bytes;
    });
  }

  async function receiveAudio(data) {
    if (!session || data.length <= SEQUENCE_BYTES || data.length > MAX_BLOCK_BYTES ||
      (data.length - SEQUENCE_BYTES) % BYTES_PER_FRAME !== 0 || session.shortBlock ||
      data.readUInt32LE(0) !== session.nextSequence) {
      throw new ProtocolError('O fluxo de áudio chegou com uma lacuna ou em formato inválido.');
    }
    const pcm = data.subarray(SEQUENCE_BYTES);
    await session.recording.append(pcm);
    const durationMs = session.recording.durationMs;
    session.signals?.audio(pcm, durationMs);
    session.nextSequence++;
    session.shortBlock = data.length < MAX_BLOCK_BYTES;
    if (session.transcriptionEnabled) {
      const tracks = splitPcm(pcm);
      for (const track of ['mic', 'meet']) session.transcribers[track].write(tracks[track]);
    }
    if (durationMs - session.lastProgressMs >= 1000) {
      session.lastProgressMs = durationMs;
      send(socket, 'session.progress', { durationMs, signals: session.signals?.snapshot(durationMs) });
    }
    if (durationMs >= MAX_DURATION_MS) await finish('duration-limit');
    else if (!sealed) resetIdleTimeout();
  }

  async function finish(reason, warning) {
    if (finished) return;
    sealed = finished = true;
    clearTimeout(timer);
    try {
      if (warning) send(socket, 'session.warning', { message: warning });
      if (!session) {
        if (warning) send(socket, 'session.error', { message: warning });
        return;
      }

      const { recording, sessionId, startedAt, captureMode, sessionMode, transcribers, opportunity, signals } = session;
      const stoppedAt = new Date().toISOString();
      const analyses = session.coaching?.stop() ?? [];
      session.development?.stop();
      session.library?.stop();
      const artifacts = {};
      if (session.legacy || session.transcriptionEnabled) artifacts.transcript = 'transcript.json';
      if (sessionMode === 'analysis') artifacts.insights = 'insights.json';
      let { segments, trackFailures } = session;
      let status = reason === 'manual' ? 'completed' : 'interrupted';
      let bot;
      let durationMs;
      let transcription;
      let videoBytes;
      let channels;
      if (session.attendee) {
        send(socket, 'session.finalizing');
        const capture = await session.attendee.finish();
        ({ bot, segments, durationMs, transcription, videoBytes, failures: trackFailures } = capture);
        status = ['manual', 'attendee-ended'].includes(reason) && bot?.state === 'ended' && videoBytes ? 'completed' : 'interrupted';
        channels = ['audio', 'video'];
        if (videoBytes) artifacts.video = 'recording.mp4';
        const issue = trackFailures.bot || trackFailures.video || trackFailures.transcript;
        if (issue) send(socket, 'session.warning', { message: issue });
      } else {
        const finalization = await Promise.allSettled([
          videoQueue.then(() => recording.finalize()),
          ...Object.values(transcribers).map(async (track) => track.finish()),
        ]);
        const failure = finalization.find(({ status }) => status === 'rejected');
        if (failure) throw failure.reason;
        if (videoFailed) {
          reason = 'server-error';
          status = 'interrupted';
          send(socket, 'session.warning', { message: 'Não foi possível salvar todo o vídeo. O áudio recebido foi preservado.' });
        }
        durationMs = recording.durationMs;
        transcription = !session.transcriptionEnabled ? 'disabled' : Object.keys(trackFailures).length ? 'partial' : 'complete';
        artifacts.audio = 'audio.wav';
        channels = ['mic', 'meet'];
        if (session.version === PROTOCOL_VERSION) {
          videoBytes = recording.videoBytes;
          if (videoBytes > 0) artifacts.video = 'video.webm';
          channels.push('video');
        }
      }
      segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
      session.commercial?.refresh();
      const commercial = session.commercial?.state;
      const completeConversation = session.attendee
        ? bot?.state === 'ended' && ['manual', 'attendee-ended'].includes(reason) : status === 'completed';
      const development = session.development?.archive(completeConversation && transcription === 'complete');
      const summarySegments = session.managedParticipants
        ? segments.filter(({ speakerId, id }) => ['seller', 'interlocutor', 'team'].includes(session.participants.roleOf(speakerId)) &&
          !session.commercial?.uses(id))
        : segments;
      const summarize = sessionMode === 'analysis' ? config.summarize : undefined;
      const result = {
        sessionId, captureMode, sessionMode, status, reason, durationMs, transcription, opportunity, segmentCount: segments.length, commercial,
        development: development ? { profile: development.profile, observationCount: development.observations.length } : undefined,
        summaryStatus: summarize ? (summarySegments.length ? 'pending' : commercial ? 'commercial-only' : 'no-transcript') : 'disabled',
      };
      if (videoBytes !== undefined) {
        result.videoBytes = videoBytes;
        result.videoStatus = videoBytes === 0 ? 'missing' : status === 'completed' ? 'complete' : 'partial';
      }
      const metadata = () => JSON.stringify({
        ...result, startedAt, stoppedAt, consentConfirmed: true, channels, artifacts, trackFailures, bot,
        participants: session.managedParticipants ? participantList() : undefined,
      }, null, 2);
      if (artifacts.transcript) {
        await recording.writeArtifact(artifacts.transcript, JSON.stringify({ sessionId, transcription, segments }, null, 2));
      }
      if (artifacts.insights) {
        await recording.writeArtifact(artifacts.insights, JSON.stringify({
          sessionId, opportunity, commercial, development, provider: session.coaching && config.model ? config.model.name : null,
          signals: signals?.archive(durationMs) ?? null, analyses, materials: session.library?.archive(segments),
        }, null, 2));
      }
      await recording.writeArtifact('metadata.json', metadata());
      if (development?.observations.length) {
        try {
          await config.sellers.saveSession(sessionId, development.observations);
        } catch (error) {
          console.error(`Falha ao salvar observações do vendedor (${error.code ?? error.name}).`);
          result.development.reviewUnavailable = true;
          await recording.writeArtifact('metadata.json', metadata());
          send(socket, 'session.warning', { message: 'As observações foram arquivadas na sessão. O perfil do vendedor não foi atualizado.' });
        }
      }
      if (opportunity && [commercial?.approval, commercial?.nextStep].some((fact) => fact?.evidence.sessionId === sessionId)) {
        try {
          await config.memory.saveCommercial(opportunity.id, commercial);
        } catch (error) {
          console.error(`Falha ao salvar o andamento comercial (${error.code ?? error.name}).`);
          send(socket, 'session.warning', { message: 'O andamento foi salvo na sessão. A memória da oportunidade não foi atualizada.' });
        }
      }

      let summary;
      if (result.summaryStatus === 'pending') {
        try {
          const text = await summarize({
            segments: summarySegments, partial: status === 'interrupted' || transcription === 'partial',
            commercialReserved: Boolean(session.commercial),
          });
          if (session.commercial && mentionsCommercialDecision(text)) {
            result.summaryStatus = 'filtered';
          } else {
            await recording.writeArtifact('summary.md', `${text}\n`);
            summary = text;
            artifacts.summary = 'summary.md';
            result.summaryStatus = 'complete';
          }
        } catch {
          result.summaryStatus = 'failed';
        }
        await recording.writeArtifact('metadata.json', metadata());
      }
      send(socket, 'session.finished', { result: { ...result, summary } });
    } catch (error) {
      console.error(`Falha ao finalizar a gravação (${error.code ?? error.name}).`);
      send(socket, 'session.error', { message: 'O servidor não conseguiu salvar os arquivos da sessão. Confira o armazenamento.' });
    } finally {
      if (socket.readyState === WebSocket.OPEN) socket.close();
      release();
    }
  }

  function scheduleEnd(reason, warning) {
    if (sealed) return;
    sealed = true;
    clearTimeout(timer);
    queue = queue.then(() => finish(reason, warning));
  }

  socket.on('message', (data, isBinary) => {
    if (sealed) return;
    if (queuedBytes + videoQueuedBytes + data.length > MAX_QUEUE_BYTES) {
      scheduleEnd('server-backpressure', 'O servidor não conseguiu gravar no ritmo de envio.');
      return;
    }
    queuedBytes += data.length;
    queue = queue.then(async () => {
      queuedBytes -= data.length;
      if (finished) return;
      try {
        if (isBinary) await receiveMedia(data);
        else {
          const message = decode(data);
          if (!session) await start(message);
          else if (message?.type === 'session.end' && END_REASONS.has(message.reason)) await finish(message.reason);
          else if (message?.type === 'session.participantRole') setParticipantRole(message);
          else if (message?.type === 'session.participantSeller') setParticipantSeller(message);
          else if (message?.type === 'session.developmentShown') session.development?.shown(message.id);
          else if (message?.type === 'session.meetingProfile') {
            if (!session.development?.setMode(message.profile)) {
              send(socket, 'session.developmentError', { message: 'Não foi possível alterar o tipo da reunião.' });
            }
          }
          else throw new ProtocolError('Comando inválido durante a gravação.');
        }
      } catch (error) {
        if (error instanceof AttendeeError) {
          send(socket, 'session.error', { message: error.message });
          await finish('attendee-start-error');
          return;
        }
        const expected = error instanceof ProtocolError || error instanceof MemoryError;
        if (!expected) console.error(`Falha ao processar a gravação (${error.code ?? error.name}).`);
        await finish(expected ? 'protocol-error' : 'server-error', expected ? error.message : 'O servidor encontrou um erro durante a captura.');
      }
    });
  });
  socket.on('error', () => scheduleEnd('connection-lost'));
  socket.on('close', () => scheduleEnd('connection-lost'));
  return () => {
    // The client can start closing the socket before the server receives its close event.
    scheduleEnd(socket.readyState === WebSocket.OPEN ? 'server-shutdown' : 'connection-lost');
    return queue;
  };
}

export function createVendrixServer({ recordingsDir = DEFAULT_DIRECTORY, extensionId, createTranscriber, summarize, model, attendee, sellerName, ragUrl } = {}) {
  if (extensionId && !extensionIdPattern.test(extensionId)) throw new Error('VENDRIX_EXTENSION_ID inválido.');
  if ((createTranscriber || summarize || model || attendee?.key) && !extensionId) throw new Error('Defina VENDRIX_EXTENSION_ID ao usar provedores externos.');
  const attendeeClient = attendee?.key ? createAttendeeClient(attendee) : null;
  const memory = extensionId ? createMemoryStore(recordingsDir) : null;
  const sellers = extensionId ? createSellerStore(recordingsDir) : null;
  const rag = createRagClient(ragUrl);
  const summary = summarize ?? (model ? (input) => summarizeMeeting({ ...input, model }) : undefined);
  const sessionConfig = { recordingsDir, createTranscriber, summarize: summary, model, memory, sellers, rag, attendee: attendeeClient, sellerName: sellerName?.trim() };
  const portal = createPortal({ recordingsDir, memory, rag });
  const http = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"status":"ok"}');
    } else {
      void portal(request, response);
    }
  });
  const streaming = new WebSocketServer({ noServer: true, maxPayload: 1 + MAX_VIDEO_CHUNK_BYTES, perMessageDeflate: false });
  let active;
  let stopping = false;

  http.on('upgrade', (request, connection, head) => {
    const origin = request.headers.origin ?? '';
    const allowed = extensionId ? origin === `chrome-extension://${extensionId}` :
      /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    if (stopping || !['/v1/stream', '/v1/memory'].includes(request.url) || !allowed) {
      connection.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    streaming.handleUpgrade(request, connection, head, (socket) => {
      if (request.url === '/v1/memory') {
        serveMemory(socket, memory, sellers);
        return;
      }
      if (active) {
        socket.on('error', () => {});
        send(socket, 'session.error', { message: 'O servidor já está processando outra reunião. Tente novamente quando ela terminar.' });
        socket.close();
        return;
      }
      active = serveSession(socket, sessionConfig, () => { active = null; });
    });
  });

  return {
    async listen(port = 8787) {
      await new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, '127.0.0.1', () => {
          http.off('error', reject);
          resolve();
        });
      });
      return http.address().port;
    },
    async close() {
      stopping = true;
      const finalizing = active?.();
      await Promise.all([
        finalizing,
        new Promise((resolve) => http.close(resolve)),
        new Promise((resolve) => streaming.close(resolve)),
      ]);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    VENDRIX_EXTENSION_ID, VENDRIX_RECORDINGS_DIR, VENDRIX_SELLER_NAME, DEEPGRAM_API_KEY,
    ATTENDEE_API_KEY, ATTENDEE_BASE_URL, ATTENDEE_BOT_NAME, VENDRIX_RAG_URL,
  } = process.env;
  try {
    const model = createTextModel();
    const server = createVendrixServer({
      recordingsDir: VENDRIX_RECORDINGS_DIR,
      extensionId: VENDRIX_EXTENSION_ID,
      sellerName: VENDRIX_SELLER_NAME,
      ragUrl: VENDRIX_RAG_URL,
      createTranscriber: DEEPGRAM_API_KEY ? (callbacks) => openDeepgramTrack({ ...callbacks, key: DEEPGRAM_API_KEY }) : undefined,
      model,
      attendee: { key: ATTENDEE_API_KEY, baseUrl: ATTENDEE_BASE_URL, botName: ATTENDEE_BOT_NAME },
    });
    const port = await server.listen();
    console.log(`Vendrix em ws://127.0.0.1:${port}/v1/stream`);
    console.log(`Portal em http://127.0.0.1:${port}/portal/`);
    console.log(DEEPGRAM_API_KEY ? 'Modo de transcrição ao vivo ativado.' : 'Modo local: gravação de áudio e vídeo ativada.');
    if (ATTENDEE_API_KEY) console.log('Captura por bot Attendee ativada.');
    if (model) console.log(`IA para copiloto e resumo: ${model.label}.`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void server.close(); });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
