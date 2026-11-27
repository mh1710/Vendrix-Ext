import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { AUDIO_PACKET, BYTES_PER_FRAME, MAX_VIDEO_CHUNK_BYTES, PROTOCOL_VERSION, SAMPLES_PER_BLOCK, SEQUENCE_BYTES, VIDEO_PACKET } from '../extension/protocol.js';
import { createRecording } from './recording.js';
import { openDeepgramTrack } from './deepgram.js';
import { summarizeWithGemini } from './summary.js';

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
    const sessionId = randomUUID();
    session = {
      sessionId, version: message.version, startedAt: new Date().toISOString(), nextSequence: 0, lastProgressMs: 0,
      recording: await createRecording(config.recordingsDir, sessionId),
      segments: [], transcribers: {}, trackFailures: {}, shortBlock: false,
    };
    const { recording, startedAt } = session;
    await recording.writeArtifact('metadata.json', JSON.stringify({ sessionId, startedAt, status: 'recording' }, null, 2));
    if (config.createTranscriber) {
      for (const track of ['mic', 'meet']) {
        session.transcribers[track] = config.createTranscriber({
          track,
          onSegment(segment) {
            const id = segment.final ? `${track}-${session.segments.length}` : `${track}-partial`;
            const entry = { ...segment, id };
            if (entry.final) session.segments.push(entry);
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
    send(socket, 'session.ready', { sessionId, transcription: config.createTranscriber ? 'enabled' : 'disabled' });
    if (!sealed) resetIdleTimeout();
  }

  function resetIdleTimeout() {
    clearTimeout(timer);
    timer = setTimeout(() => scheduleEnd('idle-timeout', 'O servidor parou de receber áudio da extensão.'), 15_000);
  }

  async function receiveMedia(data) {
    if (!session) throw new ProtocolError('Abra a sessão antes de enviar mídia.');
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
    session.nextSequence++;
    session.shortBlock = data.length < MAX_BLOCK_BYTES;
    if (config.createTranscriber) {
      const tracks = splitPcm(pcm);
      for (const track of ['mic', 'meet']) session.transcribers[track].write(tracks[track]);
    }
    const durationMs = session.recording.durationMs;
    if (durationMs - session.lastProgressMs >= 1000) {
      session.lastProgressMs = durationMs;
      send(socket, 'session.progress', { durationMs });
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

      const { recording, sessionId, startedAt, segments, trackFailures, transcribers } = session;
      const stoppedAt = new Date().toISOString();
      const drain = Promise.all(Object.values(transcribers).map((track) => track.finish()));
      await recording.finalize();
      await drain;
      segments.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
      const durationMs = recording.durationMs;
      const status = reason === 'manual' ? 'completed' : 'interrupted';
      const transcription = !config.createTranscriber ? 'disabled' : Object.keys(trackFailures).length ? 'partial' : 'complete';
      const result = {
        sessionId, status, reason, durationMs, transcription, segmentCount: segments.length,
        summaryStatus: config.summarize ? (segments.length ? 'pending' : 'no-transcript') : 'disabled',
      };
      const artifacts = { audio: 'audio.wav', transcript: 'transcript.json' };
      const channels = ['mic', 'meet'];
      if (session.version === PROTOCOL_VERSION) {
        result.videoBytes = recording.videoBytes;
        result.videoStatus = recording.videoBytes === 0 ? 'missing' : status === 'completed' ? 'complete' : 'partial';
        channels.push('video');
        if (recording.videoBytes > 0) artifacts.video = 'video.webm';
      }
      const metadata = () => JSON.stringify({
        ...result, startedAt, stoppedAt, consentConfirmed: true, channels, artifacts, trackFailures,
      }, null, 2);
      await recording.writeArtifact('transcript.json', JSON.stringify({ sessionId, transcription, segments }, null, 2));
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
        const protocol = error instanceof ProtocolError;
        if (!protocol) console.error(`Falha ao processar a gravação (${error.code ?? error.name}).`);
        await finish(protocol ? 'protocol-error' : 'server-error', protocol ? error.message : 'O servidor encontrou um erro ao gravar o áudio.');
      }
    });
  });
  socket.on('error', () => scheduleEnd('connection-lost'));
  socket.on('close', () => scheduleEnd('connection-lost'));
  return () => {
    scheduleEnd('server-shutdown');
    return queue;
  };
}

export function createVendrixServer({ recordingsDir = DEFAULT_DIRECTORY, extensionId, createTranscriber, summarize } = {}) {
  if (extensionId && !extensionIdPattern.test(extensionId)) throw new Error('VENDRIX_EXTENSION_ID inválido.');
  if ((createTranscriber || summarize) && !extensionId) throw new Error('Defina VENDRIX_EXTENSION_ID ao usar provedores externos.');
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
    if (stopping || request.url !== '/v1/stream' || !allowed) {
      connection.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    streaming.handleUpgrade(request, connection, head, (socket) => {
      if (active) {
        socket.on('error', () => {});
        send(socket, 'session.error', { message: 'O servidor já está processando outra reunião. Tente novamente quando ela terminar.' });
        socket.close();
        return;
      }
      active = serveSession(socket, { recordingsDir, createTranscriber, summarize }, () => { active = null; });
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
  const { VENDRIX_EXTENSION_ID, DEEPGRAM_API_KEY, GEMINI_API_KEY, GEMINI_MODEL, VENDRIX_RECORDINGS_DIR } = process.env;
  try {
    const server = createVendrixServer({
      recordingsDir: VENDRIX_RECORDINGS_DIR,
      extensionId: VENDRIX_EXTENSION_ID,
      createTranscriber: DEEPGRAM_API_KEY ? (callbacks) => openDeepgramTrack({ ...callbacks, key: DEEPGRAM_API_KEY }) : undefined,
      summarize: GEMINI_API_KEY ? (input) => summarizeWithGemini({ ...input, key: GEMINI_API_KEY, model: GEMINI_MODEL }) : undefined,
    });
    const port = await server.listen();
    console.log(`Vendrix em ws://127.0.0.1:${port}/v1/stream`);
    console.log(DEEPGRAM_API_KEY ? 'Modo de transcrição ao vivo ativado.' : 'Modo local: gravação de áudio e vídeo ativada.');
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void server.close(); });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
