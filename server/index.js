import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AUDIO_PACKET, BYTES_PER_FRAME, MAX_VIDEO_CHUNK_BYTES, MEET_ROOM_PATH, PROTOCOL_VERSION, SAMPLES_PER_BLOCK, SEQUENCE_BYTES, VIDEO_PACKET } from '../extension/protocol.js';
import { createArchive, createRecording } from './recording.js';
import { openDeepgramTrack } from './deepgram.js';
import { AttendeeError, createAttendeeClient } from './attendee.js';
import { createAttendeeMeeting } from './attendee-session.js';
import { summarizeMeeting } from './summary.js';
import { createTextModel } from './models.js';
import { createMemoryStore, MemoryError } from './memory.js';
import { createCoaching } from './coaching.js';
import { createSpeechSignals } from './signals.js';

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

function serveMemory(socket, memory) {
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
  let timer = setTimeout(() => scheduleEnd('idle-timeout', 'A extensão não abriu a sessão a tempo.'), 8_000);

  async function start(message) {
    if (message?.type !== 'session.start' || ![1, PROTOCOL_VERSION].includes(message.version) || message.consentConfirmed !== true) {
      throw new ProtocolError('Confirmação de gravação ou versão da extensão inválida.');
    }
    const captureMode = message.captureMode ?? 'browser';
    if (captureMode !== 'browser' && captureMode !== 'attendee') throw new ProtocolError('Origem de captura inválida.');
    const usesAttendee = captureMode === 'attendee';
    if (usesAttendee) {
      if (!config.attendee) throw new ProtocolError('Configure ATTENDEE_API_KEY no servidor para usar o bot.');
      if (message.version !== PROTOCOL_VERSION || typeof message.meetingPath !== 'string' || !MEET_ROOM_PATH.test(message.meetingPath)) {
        throw new ProtocolError('Selecione uma reunião válida do Google Meet para o bot.');
      }
    }
    const opportunityId = message.opportunityId;
    if (opportunityId != null && (!config.memory || typeof opportunityId !== 'string' || !opportunityId)) {
      throw new ProtocolError('Selecione uma oportunidade cadastrada na memória comercial.');
    }
    clearTimeout(timer);
    const memory = config.memory ? await config.memory.snapshot(opportunityId) : { opportunity: null, sources: [] };
    if (sealed) return;
    const sessionId = randomUUID();
    const recording = await (usesAttendee ? createArchive : createRecording)(config.recordingsDir, sessionId);
    session = {
      sessionId, captureMode, version: message.version, startedAt: new Date().toISOString(), nextSequence: 0, lastProgressMs: 0,
      recording,
      segments: [], transcribers: {}, trackFailures: {}, shortBlock: false,
      opportunity: memory.opportunity, signals: usesAttendee ? null : createSpeechSignals(),
    };
    const { startedAt, opportunity } = session;
    const transcriptionEnabled = usesAttendee || config.createTranscriber;
    if (transcriptionEnabled && config.model) {
      session.coaching = createCoaching({
        model: config.model, memory,
        getAudioState: usesAttendee ? undefined : () => {
          const atMs = recording.durationMs;
          return { atMs, signals: session.signals.snapshot(atMs) };
        },
        onAnalysis: (analysis) => send(socket, 'coaching.analysis', { analysis }),
        onIssue: (message) => send(socket, 'coaching.warning', { message }),
      });
    }
    const metadata = {
      sessionId, captureMode, startedAt, opportunity, consentConfirmed: true,
      status: usesAttendee ? 'starting' : 'recording',
    };
    if (usesAttendee) {
      session.attendee = createAttendeeMeeting({
        client: config.attendee, meetingPath: message.meetingPath, sessionId, archive: recording,
        onState: (state) => send(socket, 'attendee.state', { state }),
        onProgress: (durationMs) => send(socket, 'session.progress', { durationMs }),
        onSegment(segment) {
          session.coaching?.add(segment);
          send(socket, 'transcript.segment', { segment });
        },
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
    } else if (config.createTranscriber) {
      for (const track of ['mic', 'meet']) {
        session.transcribers[track] = config.createTranscriber({
          track,
          onSegment(segment) {
            const id = segment.final ? `${track}-${session.segments.length}` : `${track}-partial`;
            const entry = { ...segment, id };
            if (entry.final) {
              session.segments.push(entry);
              session.signals.segment(entry);
              session.coaching?.add(entry);
            }
            send(socket, 'transcript.segment', { segment: entry });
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
      sessionId, opportunity, captureMode, botState, transcription: transcriptionEnabled ? 'enabled' : 'disabled',
      coachingProvider: session.coaching ? config.model.label : null,
    });
    if (usesAttendee) session.attendee.start();
    else resetIdleTimeout();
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
    if (session.recording.videoBytes === 0 && (payload.length < 4 || payload.readUInt32BE(0) !== 0x1a45dfa3)) {
      throw new ProtocolError('O fluxo de vídeo chegou sem o cabeçalho WebM.');
    }
    await session.recording.appendVideo(payload);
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
    session.signals.audio(pcm, durationMs);
    session.nextSequence++;
    session.shortBlock = data.length < MAX_BLOCK_BYTES;
    if (config.createTranscriber) {
      const tracks = splitPcm(pcm);
      for (const track of ['mic', 'meet']) session.transcribers[track].write(tracks[track]);
    }
    if (durationMs - session.lastProgressMs >= 1000) {
      session.lastProgressMs = durationMs;
      send(socket, 'session.progress', { durationMs, signals: session.signals.snapshot(durationMs) });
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

      const { recording, sessionId, startedAt, captureMode, transcribers, opportunity, signals } = session;
      const stoppedAt = new Date().toISOString();
      const analyses = session.coaching?.stop() ?? [];
      const artifacts = { transcript: 'transcript.json', insights: 'insights.json' };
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
        const drain = Promise.all(Object.values(transcribers).map((track) => track.finish()));
        await recording.finalize();
        await drain;
        durationMs = recording.durationMs;
        transcription = !config.createTranscriber ? 'disabled' : Object.keys(trackFailures).length ? 'partial' : 'complete';
        artifacts.audio = 'audio.wav';
        channels = ['mic', 'meet'];
        if (session.version === PROTOCOL_VERSION) {
          videoBytes = recording.videoBytes;
          if (videoBytes > 0) artifacts.video = 'video.webm';
          channels.push('video');
        }
      }
      segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
      const result = {
        sessionId, captureMode, status, reason, durationMs, transcription, opportunity, segmentCount: segments.length,
        summaryStatus: config.summarize ? (segments.length ? 'pending' : 'no-transcript') : 'disabled',
      };
      if (videoBytes !== undefined) {
        result.videoBytes = videoBytes;
        result.videoStatus = videoBytes === 0 ? 'missing' : status === 'completed' ? 'complete' : 'partial';
      }
      const metadata = () => JSON.stringify({
        ...result, startedAt, stoppedAt, consentConfirmed: true, channels, artifacts, trackFailures, bot,
      }, null, 2);
      await recording.writeArtifact('transcript.json', JSON.stringify({ sessionId, transcription, segments }, null, 2));
      await recording.writeArtifact('insights.json', JSON.stringify({
        sessionId, opportunity, provider: session.coaching ? config.model.name : null,
        signals: signals?.archive(durationMs) ?? null, analyses,
      }, null, 2));
      await recording.writeArtifact('metadata.json', metadata());

      let summary;
      if (result.summaryStatus === 'pending') {
        try {
          const text = await config.summarize({ segments, partial: status === 'interrupted' || transcription === 'partial' });
          await recording.writeArtifact('summary.md', `${text}\n`);
          summary = text;
          artifacts.summary = 'summary.md';
          result.summaryStatus = 'complete';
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
    if (queuedBytes + data.length > MAX_QUEUE_BYTES) {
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

export function createVendrixServer({ recordingsDir = DEFAULT_DIRECTORY, extensionId, createTranscriber, summarize, model, attendee } = {}) {
  if (extensionId && !extensionIdPattern.test(extensionId)) throw new Error('VENDRIX_EXTENSION_ID inválido.');
  if ((createTranscriber || summarize || model || attendee?.key) && !extensionId) throw new Error('Defina VENDRIX_EXTENSION_ID ao usar provedores externos.');
  const attendeeClient = attendee?.key ? createAttendeeClient(attendee) : null;
  const memory = extensionId ? createMemoryStore(recordingsDir) : null;
  const summary = summarize ?? (model ? (input) => summarizeMeeting({ ...input, model }) : undefined);
  const http = createServer((request, response) => {
    const health = request.method === 'GET' && request.url === '/healthz';
    response.writeHead(health ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(health ? { status: 'ok' } : { error: 'not found' }));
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
        serveMemory(socket, memory);
        return;
      }
      if (active) {
        socket.on('error', () => {});
        send(socket, 'session.error', { message: 'O servidor já está processando outra reunião. Tente novamente quando ela terminar.' });
        socket.close();
        return;
      }
      active = serveSession(socket, { recordingsDir, createTranscriber, summarize: summary, model, memory, attendee: attendeeClient }, () => { active = null; });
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
  const { VENDRIX_EXTENSION_ID, DEEPGRAM_API_KEY, VENDRIX_RECORDINGS_DIR, ATTENDEE_API_KEY, ATTENDEE_BASE_URL, ATTENDEE_BOT_NAME } = process.env;
  try {
    const model = createTextModel();
    const server = createVendrixServer({
      recordingsDir: VENDRIX_RECORDINGS_DIR,
      extensionId: VENDRIX_EXTENSION_ID,
      createTranscriber: DEEPGRAM_API_KEY ? (callbacks) => openDeepgramTrack({ ...callbacks, key: DEEPGRAM_API_KEY }) : undefined,
      model,
      attendee: { key: ATTENDEE_API_KEY, baseUrl: ATTENDEE_BASE_URL, botName: ATTENDEE_BOT_NAME },
    });
    const port = await server.listen();
    console.log(`Vendrix em ws://127.0.0.1:${port}/v1/stream`);
    console.log(DEEPGRAM_API_KEY ? 'Modo de transcrição ao vivo ativado.' : 'Modo local: gravação de áudio e vídeo ativada.');
    if (ATTENDEE_API_KEY) console.log('Captura por bot Attendee ativada.');
    if (model) console.log(`IA para copiloto e resumo: ${model.label}.`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void server.close(); });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
