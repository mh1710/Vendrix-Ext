import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { AUDIO_PACKET, PROTOCOL_VERSION, SAMPLES_PER_BLOCK, VIDEO_PACKET } from '../extension/protocol.js';
import { readSegments } from '../server/deepgram.js';
import { createVendrixServer } from '../server/index.js';
import { createSpeechSignals } from '../server/signals.js';

const extensionId = 'a'.repeat(32);

async function setup(t, config = {}) {
  const recordingsDir = await mkdtemp(join(tmpdir(), 'vendrix-stream-'));
  const server = createVendrixServer({ recordingsDir, extensionId, ...config });
  const port = await server.listen(0);
  t.after(async () => {
    await server.close();
    await rm(recordingsDir, { recursive: true, force: true });
  });
  return { server, recordingsDir, url: `ws://127.0.0.1:${port}/v1/stream` };
}

async function connect(url) {
  const socket = new WebSocket(url, { origin: `chrome-extension://${extensionId}` });
  const events = [];
  socket.on('message', (data) => events.push(JSON.parse(data.toString())));
  await once(socket, 'open');
  return { socket, events };
}

function waitFor(socket, type) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error(`Evento não recebido: ${type}`)); }, 3000);
    function cleanup() {
      clearTimeout(timeout);
      socket.off('message', handleMessage);
      socket.off('close', handleClose);
    }
    function handleMessage(data) {
      const event = JSON.parse(data.toString());
      if (event.type !== type) return;
      cleanup();
      resolve(event);
    }
    function handleClose() {
      cleanup();
      reject(new Error(`Conexão encerrou antes de ${type}`));
    }
    socket.on('message', handleMessage);
    socket.on('close', handleClose);
  });
}

function start(socket, consentConfirmed = true, version = 1, fields = {}) {
  socket.send(JSON.stringify({ type: 'session.start', version, consentConfirmed, ...fields }));
  return waitFor(socket, consentConfirmed ? 'session.ready' : 'session.error');
}

function media(type, payload) {
  return Buffer.concat([Buffer.from([type]), payload]);
}

function block(sequence, sampleCount = SAMPLES_PER_BLOCK) {
  const packet = Buffer.alloc(4 + sampleCount * 4);
  packet.writeUInt32LE(sequence, 0);
  for (let i = 0; i < sampleCount; i++) {
    packet.writeInt16LE(1200, 4 + i * 4);
    packet.writeInt16LE(-2100, 6 + i * 4);
  }
  return packet;
}

function mockResult(words, final = true) {
  return {
    type: 'Results', start: 0, duration: 0.12, is_final: final,
    channel: { alternatives: [{ transcript: words.map((word) => word.punctuated_word).join(' '), words }] },
  };
}

test('streams both channels, receives diarized segments, and persists the final wave and summary', async (t) => {
  const samples = { mic: [], meet: [] };
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      return {
        write(pcm) {
          samples[track].push({ first: pcm.readInt16LE(0), size: pcm.length });
          if (samples[track].length !== 1) return;
          const result = mockResult([{ speaker: 0, start: 0.01, end: 0.04, punctuated_word: 'Olá' }], false);
          readSegments(result, track).forEach(onSegment);
        },
        async finish() {
          const words = track === 'mic'
            ? [{ start: 0.01, end: 0.04, punctuated_word: 'Olá.' }]
            : [
                { speaker: 0, start: 0.05, end: 0.08, punctuated_word: 'Tudo' },
                { speaker: 0, start: 0.08, end: 0.09, punctuated_word: 'bem?' },
                { speaker: 1, start: 0.1, end: 0.11, punctuated_word: 'Sim.' },
              ];
          readSegments(mockResult(words), track).forEach(onSegment);
        },
      };
    },
    async summarize({ segments, partial }) {
      assert.equal(partial, false);
      assert.deepEqual(segments.map(({ speakerId }) => speakerId), ['local', 'remote-0', 'remote-1']);
      return 'Resumo de teste.';
    },
  });

  const { socket, events } = await connect(url);
  const { sessionId, transcription } = await start(socket);
  assert.equal(transcription, 'enabled');
  socket.send(block(0));
  socket.send(block(1, 320));
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  const { result } = await waitFor(socket, 'session.finished');
  assert.equal(result.durationMs, 120);
  assert.equal(result.status, 'completed');
  assert.equal(result.summary, 'Resumo de teste.');
  assert.deepEqual(samples.mic, [{ first: 1200, size: 3200 }, { first: 1200, size: 640 }]);
  assert.deepEqual(samples.meet, [{ first: -2100, size: 3200 }, { first: -2100, size: 640 }]);
  assert.equal(events.filter((event) => event.type === 'transcript.segment' && !event.segment.final).length, 2);

  const directory = join(recordingsDir, sessionId);
  const wav = await readFile(join(directory, 'audio.wav'));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 16_000);
  assert.equal(wav.readUInt32LE(40), 7680);
  assert.equal(wav.length, 44 + 7680);
  assert.equal(wav.readInt16LE(44), 1200);
  assert.equal(wav.readInt16LE(46), -2100);
  const transcript = JSON.parse(await readFile(join(directory, 'transcript.json'), 'utf8'));
  assert.deepEqual(transcript.segments.map(({ text }) => text), ['Olá.', 'Tudo bem?', 'Sim.']);
  assert.equal(await readFile(join(directory, 'summary.md'), 'utf8'), 'Resumo de teste.\n');
});

async function memoryCall(url, message, type = 'memory.result') {
  const { socket } = await connect(url.replace('/v1/stream', '/v1/memory'));
  const reply = waitFor(socket, type);
  socket.send(JSON.stringify(message));
  return reply;
}

test('uses saved opportunity evidence in live coaching and only stores reviewed notes from the linked meeting', async (t) => {
  const prompts = [];
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      let sent = false;
      return {
        write() {
          if (sent) return;
          sent = true;
          onSegment({
            track, final: true, startMs: 0, endMs: 90,
            speakerId: track === 'mic' ? 'local' : 'remote-0',
            text: track === 'mic' ? 'Qual é a prioridade hoje?' : 'O prazo de homologação nos preocupa.',
          });
        },
        async finish() {},
      };
    },
    model: {
      name: 'groq', label: 'Groq', summaryInputChars: 6_000,
      async generate({ input, json }) {
        if (!json) return 'Resumo da reunião simulada.';
        prompts.push(input);
        const spoken = input.transcript.find(({ track }) => track === 'meet');
        const playbook = input.sources.find(({ kind }) => kind === 'playbook');
        return JSON.stringify({
          suggestion: { text: 'Qual é a data limite para homologação?', evidenceIds: [spoken.id, playbook.id] },
          sentiment: { label: 'concern', segmentId: spoken.id },
        });
      },
    },
  });
  await memoryCall(url, { type: 'memory.savePlaybook', playbook: 'Pergunte pelo prazo de homologação se houver dúvida.' });
  const createClient = { type: 'memory.saveOpportunity', name: 'Indústria Sul', context: 'Equipe avalia a homologação.' };
  const { result: client } = await memoryCall(url, createClient);
  assert.deepEqual((await memoryCall(url, createClient)).result, client);
  const { result: other } = await memoryCall(url, { type: 'memory.saveOpportunity', name: 'Outro cliente', context: 'Segredo único de outra oportunidade.' });
  const first = await connect(url);
  const { sessionId, opportunity } = await start(first.socket, true, PROTOCOL_VERSION, { opportunityId: client.id });
  assert.deepEqual(opportunity, client);
  first.socket.send(media(AUDIO_PACKET, block(0)));
  first.socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  const { result } = await waitFor(first.socket, 'session.finished');
  assert.equal(result.summary, 'Resumo da reunião simulada.');
  const transcript = JSON.parse(await readFile(join(recordingsDir, sessionId, 'transcript.json'), 'utf8'));
  const spoken = transcript.segments.find(({ track }) => track === 'meet');
  const note = { type: 'memory.saveNote', opportunityId: client.id, sessionId, segmentId: spoken.id, text: 'Validar o prazo de homologação.' };
  const { result: savedNote } = await memoryCall(url, note);
  assert.equal((await memoryCall(url, note)).result.id, savedNote.id);
  assert.match((await memoryCall(url, { ...note, opportunityId: other.id }, 'memory.error')).message, /pertencer/);

  const second = await connect(url);
  const ready = await start(second.socket, true, PROTOCOL_VERSION, { opportunityId: client.id });
  const analysisEvent = waitFor(second.socket, 'coaching.analysis');
  for (let sequence = 0; sequence < 27; sequence++) {
    const audio = block(sequence);
    if (sequence >= 4) audio.fill(0, 4);
    second.socket.send(media(AUDIO_PACKET, audio));
  }
  const { analysis } = await analysisEvent;
  assert.equal(analysis.suggestion.evidence[0].kind, 'transcript');
  assert.equal(analysis.suggestion.evidence[1].kind, 'playbook');
  assert.equal(analysis.sentiment.label, 'concern');
  const historicalSource = prompts[0].sources.find(({ kind }) => kind === 'history');
  assert.equal(historicalSource.sessionId, sessionId);
  assert.ok(!JSON.stringify(prompts[0]).includes('Segredo único'));

  const finished = waitFor(second.socket, 'session.finished');
  second.socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  await finished;
  const insights = JSON.parse(await readFile(join(recordingsDir, ready.sessionId, 'insights.json'), 'utf8'));
  assert.equal(insights.analyses.length, 1);
  assert.equal(insights.signals.pauses, 1);
  assert.equal(insights.signals.final.pauseMs, 2300);
  assert.equal(insights.signals.audibleOverlapMs, 400);
});

test('estimates pace using the seller’s speech and expires old measurements', () => {
  const signals = createSpeechSignals();
  signals.segment({ track: 'mic', startMs: 3_000, endMs: 13_000, text: 'palavra '.repeat(20) });
  signals.segment({ track: 'meet', startMs: 1_000, endMs: 5_000, text: 'palavra '.repeat(40) });
  assert.equal(signals.snapshot(14_000).paceWpm, 120);
  assert.equal(signals.snapshot(104_000).paceWpm, null);
});

test('preserves audio received before a disconnect and marks the recording interrupted', async (t) => {
  const { recordingsDir, server, url } = await setup(t);
  const { socket } = await connect(url);
  const { sessionId } = await start(socket);
  socket.send(block(0));
  socket.close();
  await once(socket, 'close');
  await server.close();
  const directory = join(recordingsDir, sessionId);
  const metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
  assert.equal(metadata.status, 'interrupted');
  assert.equal(metadata.reason, 'connection-lost');
  assert.equal(metadata.durationMs, 100);
  assert.equal((await readFile(join(directory, 'audio.wav'))).readUInt32LE(40), 6400);
});

test('rejects a missing recording confirmation before creating artifacts', async (t) => {
  const { recordingsDir, url } = await setup(t);
  const { socket } = await connect(url);
  assert.match((await start(socket, false)).message, /Confirmação/);
  assert.deepEqual(await readdir(recordingsDir), []);
});

test('keeps the already-written audio when a block sequence has a gap', async (t) => {
  const { recordingsDir, url } = await setup(t);
  const { socket } = await connect(url);
  const { sessionId } = await start(socket);
  socket.send(block(0));
  socket.send(block(2));
  const { result } = await waitFor(socket, 'session.finished');
  assert.equal(result.reason, 'protocol-error');
  assert.equal(result.durationMs, 100);
  assert.equal((await readFile(join(recordingsDir, sessionId, 'audio.wav'))).readUInt32LE(40), 6400);
});

test('stores interleaved WebM chunks in order without disturbing the audio sequence', async (t) => {
  const { recordingsDir, url } = await setup(t);
  const { socket } = await connect(url);
  const { sessionId } = await start(socket, true, PROTOCOL_VERSION);
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]);
  const tail = Buffer.alloc(32 * 1024, 0xfa);
  socket.send(media(AUDIO_PACKET, block(0)));
  socket.send(media(VIDEO_PACKET, header));
  socket.send(media(AUDIO_PACKET, block(1, 320)));
  socket.send(media(VIDEO_PACKET, tail));
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));

  const { result } = await waitFor(socket, 'session.finished');
  assert.equal(result.durationMs, 120);
  assert.equal(result.videoStatus, 'complete');
  const directory = join(recordingsDir, sessionId);
  const metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
  assert.deepEqual(metadata.channels, ['mic', 'meet', 'video']);
  assert.equal(metadata.artifacts.video, 'video.webm');
  assert.equal(metadata.videoBytes, header.length + tail.length);
  assert.deepEqual(await readFile(join(directory, 'video.webm')), Buffer.concat([header, tail]));
});

test('retains received video and marks it partial after a disconnect', async (t) => {
  const { recordingsDir, server, url } = await setup(t);
  const { socket } = await connect(url);
  const { sessionId } = await start(socket, true, PROTOCOL_VERSION);
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]);
  socket.send(media(VIDEO_PACKET, header));
  socket.send(media(AUDIO_PACKET, block(0)));
  socket.close();
  await once(socket, 'close');
  await server.close();

  const directory = join(recordingsDir, sessionId);
  const metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
  assert.equal(metadata.reason, 'connection-lost');
  assert.equal(metadata.videoStatus, 'partial');
  assert.deepEqual(await readFile(join(directory, 'video.webm')), header);
});
