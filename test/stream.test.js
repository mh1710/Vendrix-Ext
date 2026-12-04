import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, open, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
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

function waitFor(socket, type, matches = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error(`Evento não recebido: ${type}`)); }, 3000);
    function cleanup() {
      clearTimeout(timeout);
      socket.off('message', handleMessage);
      socket.off('close', handleClose);
    }
    function handleMessage(data) {
      const event = JSON.parse(data.toString());
      if (event.type !== type || !matches(event)) return;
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

test('separates recording and transcription even when analysis is configured', async (t) => {
  let transcribers = 0;
  let modelCalls = 0;
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      transcribers++;
      return {
        write() {
          if (track === 'mic') onSegment({ track, speakerId: 'local', startMs: 0, endMs: 80, text: 'Olá.', final: true });
        },
        async finish() {},
      };
    },
    model: { name: 'groq', label: 'Groq', async generate() { modelCalls++; return '{}'; } },
  });

  for (const sessionMode of ['recording', 'transcription']) {
    const { socket, events } = await connect(url);
    const ready = await start(socket, true, PROTOCOL_VERSION, { sessionMode });
    const transcribing = sessionMode === 'transcription';
    assert.equal(ready.sessionMode, sessionMode);
    assert.equal(ready.transcription, transcribing ? 'enabled' : 'disabled');
    assert.equal(ready.coachingLocal, false);
    assert.equal(ready.coachingProvider, null);
    const finished = waitFor(socket, 'session.finished');
    socket.send(media(AUDIO_PACKET, block(0)));
    socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
    const { result } = await finished;
    assert.equal(result.segmentCount, transcribing ? 1 : 0);
    assert.equal(result.summaryStatus, 'disabled');
    assert.equal(events.some(({ type }) => type === 'transcript.segment'), transcribing);
    assert.deepEqual((await readdir(join(recordingsDir, ready.sessionId))).sort(), [
      'audio.wav', 'metadata.json', ...(transcribing ? ['transcript.json'] : []),
    ]);
  }
  assert.equal(transcribers, 2);
  assert.equal(modelCalls, 0);
});

test('reports missing transcription configuration when the user selects transcription by tab', async (t) => {
  const { recordingsDir, url } = await setup(t);
  const { socket } = await connect(url);
  const error = waitFor(socket, 'session.error');
  socket.send(JSON.stringify({
    type: 'session.start', version: PROTOCOL_VERSION, consentConfirmed: true, sessionMode: 'transcription',
  }));
  assert.match((await error).message, /DEEPGRAM_API_KEY/);
  assert.deepEqual(await readdir(recordingsDir), []);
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

test('publishes a correction and affirmation while the contextual model is waiting', { timeout: 6_000 }, async (t) => {
  const transcribers = new Map();
  const started = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      transcribers.set(track, onSegment);
      return { write() {}, async finish() {} };
    },
    model: {
      name: 'groq', label: 'Groq', summaryInputChars: 6_000,
      async generate({ input, json }) {
        if (!json) return 'Resumo de teste.';
        started.resolve(input);
        return answer.promise;
      },
    },
  });
  const { socket } = await connect(url);
  const ready = await start(socket);
  assert.equal(ready.coachingLocal, true);

  function caption(track, startMs, endMs, text, final = true) {
    transcribers.get(track)({
      track, speakerId: track === 'mic' ? 'local' : 'remote-0', startMs, endMs, text, final,
    });
  }

  try {
    caption('meet', 0, 800, 'O prazo de homologação nos preocupa.');
    const input = await started.promise;
    const cueId = input.transcript[0].id;
    const correctionEvent = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.source === 'local');
    caption('mic', 1_000, 2_300, 'Vamos passar para outro assunto.', false);
    caption('mic', 1_000, 2_300, 'Vamos passar para outro assunto.');
    const { analysis: correction } = await correctionEvent;
    assert.equal(correction.suggestion.kind, 'correction');
    assert.match(correction.suggestion.text, /prazo/);
    assert.deepEqual(correction.suggestion.evidence.map(({ id }) => id), [cueId, 'mic-1']);

    const affirmationEvent = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.source === 'local');
    caption('meet', 3_000, 3_800, 'Ainda não sabemos quem valida a proposta.');
    caption('mic', 4_000, 5_300, 'Quem precisa validar a proposta?');
    const { analysis: affirmation } = await affirmationEvent;
    assert.equal(affirmation.suggestion.kind, 'affirmation');
    assert.equal(affirmation.suggestion.evidence[1].id, 'mic-3');

    const contextualEvent = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.source === 'model');
    answer.resolve(JSON.stringify({
      suggestion: { kind: 'correction', text: 'Pergunte pelo prazo.', evidenceIds: [cueId] },
      sentiment: { label: 'concern', segmentId: cueId },
    }));
    const { analysis: contextual } = await contextualEvent;
    assert.equal(contextual.suggestion, null);
    assert.equal(contextual.sentiment.label, 'concern');
  } finally {
    answer.resolve('{}');
  }

  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  await finished;
  const insights = JSON.parse(await readFile(join(recordingsDir, ready.sessionId, 'insights.json'), 'utf8'));
  assert.deepEqual(insights.analyses.map(({ suggestion }) => suggestion?.kind ?? null), ['correction', 'affirmation', null]);
});

test('targets multiple sellers, includes team context and keeps excluded voices out of analysis', async (t) => {
  const callbacks = new Map();
  const prompts = [];
  const summaries = [];
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      callbacks.set(track, onSegment);
      return { write() {}, async finish() {} };
    },
    model: {
      name: 'groq', label: 'Groq',
      async generate({ input }) {
        prompts.push(input);
        const buyer = input.transcript.find(({ role, text }) => role === 'interlocutor' && text.includes('preocupa'));
        const localQuote = input.transcript.find(({ speakerId }) => speakerId === 'local');
        return JSON.stringify({
          suggestion: { kind: 'affirmation', targetSpeakerId: 'remote-0', text: 'Boa pergunta.', evidenceIds: [localQuote.id] },
          sentiment: { label: 'concern', segmentId: buyer.id },
        });
      },
    },
    async summarize({ segments }) {
      summaries.push(segments);
      return 'Resumo simulado.';
    },
  });
  const { socket } = await connect(url);
  const ready = await start(socket, true, PROTOCOL_VERSION, { sessionMode: 'analysis' });
  assert.deepEqual(ready.participants, [{ id: 'local', label: 'Você', role: 'seller' }]);

  function caption(speakerId, startMs, text) {
    const track = speakerId === 'local' ? 'mic' : 'meet';
    callbacks.get(track)({ track, speakerId, startMs, endMs: startMs + 150, text, final: true });
  }

  const roster = waitFor(socket, 'session.participants', ({ participants }) => participants.length === 5);
  caption('remote-0', 0, 'Bom dia.');
  caption('remote-1', 200, 'A equipe já preparou a demonstração.');
  caption('remote-2', 400, 'Podemos começar.');
  caption('remote-3', 600, 'Comentário que não deve entrar na análise.');
  assert.ok((await roster).participants.filter(({ role }) => role === 'unassigned').length === 4);

  for (const [speakerId, role] of [['remote-0', 'seller'], ['remote-1', 'team'], ['remote-2', 'interlocutor'], ['remote-3', 'ignored']]) {
    const updated = waitFor(socket, 'session.participants', (event) => event.rolesChanged &&
      event.participants.some((person) => person.id === speakerId && person.role === role));
    socket.send(JSON.stringify({ type: 'session.participantRole', speakerId, role }));
    await updated;
  }
  const rejected = waitFor(socket, 'session.participantError');
  socket.send(JSON.stringify({ type: 'session.participantRole', speakerId: 'unknown', role: 'seller' }));
  await rejected;

  const affirmation = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.suggestion?.kind === 'affirmation');
  caption('remote-2', 1_000, 'O prazo de homologação nos preocupa.');
  caption('local', 1_300, 'Qual é a data-limite?');
  assert.equal((await affirmation).analysis.suggestion.target.id, 'local');

  const correction = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.suggestion?.kind === 'correction');
  const contextual = waitFor(socket, 'coaching.analysis', ({ analysis }) => analysis.source === 'model');
  caption('remote-2', 2_000, 'Ainda não sabemos quem valida a proposta.');
  caption('remote-0', 2_300, 'Vamos passar para outro assunto.');
  assert.equal((await correction).analysis.suggestion.target.id, 'remote-0');
  const { analysis } = await contextual;
  assert.equal(analysis.suggestion, null);
  assert.equal(analysis.sentiment.evidence.speakerId, 'remote-2');
  assert.deepEqual(prompts[0].sellers.map(({ id }) => id), ['local', 'remote-0']);
  assert.equal(prompts[0].transcript.find(({ speakerId }) => speakerId === 'remote-1').role, 'team');
  assert.equal(prompts[0].transcript.some(({ speakerId }) => speakerId === 'remote-3'), false);

  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  await finished;
  const folder = join(recordingsDir, ready.sessionId);
  const metadata = JSON.parse(await readFile(join(folder, 'metadata.json'), 'utf8'));
  assert.equal(metadata.participants.find(({ id }) => id === 'remote-3').role, 'ignored');
  const transcript = JSON.parse(await readFile(join(folder, 'transcript.json'), 'utf8'));
  assert.ok(transcript.segments.some(({ speakerId }) => speakerId === 'remote-3'));
  assert.equal(summaries[0].some(({ speakerId }) => speakerId === 'remote-3'), false);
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
  const close = WebSocket.prototype.close;
  let shutdown;
  // Start shutdown after the server receives the close frame, before its close event.
  t.mock.method(WebSocket.prototype, 'close', function (...args) {
    close.apply(this, args);
    if (this !== socket) shutdown ??= server.close();
  });
  socket.send(block(0));
  socket.close();
  await once(socket, 'close');
  assert.ok(shutdown);
  await shutdown;
  const directory = join(recordingsDir, sessionId);
  const metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
  assert.equal(metadata.status, 'interrupted');
  assert.equal(metadata.reason, 'connection-lost');
  assert.equal(metadata.durationMs, 100);
  assert.equal((await readFile(join(directory, 'audio.wav'))).readUInt32LE(40), 6400);
});

test('reports server shutdown when the recording connection is still open', async (t) => {
  const { server, url } = await setup(t);
  const { socket } = await connect(url);
  await start(socket);

  const [{ result }] = await Promise.all([waitFor(socket, 'session.finished'), server.close()]);
  assert.equal(result.status, 'interrupted');
  assert.equal(result.reason, 'server-shutdown');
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

test('delivers audio to transcription while a video write is blocked', async (t) => {
  const { recordingsDir, url } = await setup(t, {
    createTranscriber({ track, onSegment }) {
      return {
        write() {
          if (track === 'mic') onSegment({ track, speakerId: 'local', startMs: 0, endMs: 80, text: 'Olá.', final: true });
        },
        async finish() {},
      };
    },
  });
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]);
  const disk = new EventEmitter();
  const releaseVideo = Promise.withResolvers();
  const probePath = join(recordingsDir, 'probe');
  const probe = await open(probePath, 'w');
  const prototype = Object.getPrototypeOf(probe);
  const write = prototype.write;
  await probe.close();
  await rm(probePath);
  t.mock.method(prototype, 'write', async function (data, ...args) {
    if (Buffer.isBuffer(data) && data.equals(header)) {
      disk.emit('video');
      await releaseVideo.promise;
    }
    return write.call(this, data, ...args);
  });

  const { socket } = await connect(url);
  const { sessionId } = await start(socket, true, PROTOCOL_VERSION);
  const videoStarted = once(disk, 'video', { signal: AbortSignal.timeout(3_000) });
  const captionEvent = waitFor(socket, 'transcript.segment');
  try {
    socket.send(media(VIDEO_PACKET, header));
    socket.send(media(AUDIO_PACKET, block(0)));
    const [, { segment }] = await Promise.all([videoStarted, captionEvent]);
    assert.equal(segment.text, 'Olá.');
  } finally {
    releaseVideo.resolve();
  }

  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  assert.equal((await finished).result.status, 'completed');
  assert.deepEqual(await readFile(join(recordingsDir, sessionId, 'video.webm')), header);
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

const attendeeBotId = 'bot_vendrix_test';
const mp4Fixture = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
const attendeeStart = Date.now() - 10_000;
const attendeeStartMessage = { captureMode: 'attendee', meetingPath: '/abc-defg-hij' };

function caption(speaker_uuid, speaker_name, relativeMs, transcript) {
  return {
    speaker_uuid, speaker_name, timestamp_ms: attendeeStart + relativeMs, duration_ms: 280,
    transcription: { transcript },
  };
}

async function setupAttendee(t, options = {}) {
  const fixture = { state: 'waiting_room', rows: [], requests: [], video: mp4Fixture, leaves: 0 };
  const endpoint = '/api/v1/bots';
  const provider = createServer(async (request, response) => {
    const url = new URL(request.url, fixture.baseUrl);
    fixture.requests.push({
      method: request.method, path: url.pathname, query: url.search, authorization: request.headers.authorization,
    });
    const json = (code, value) => {
      response.writeHead(code, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    const details = () => ({
      id: attendeeBotId, state: fixture.state,
      events: [{ type: 'recording_permission_granted', created_at: new Date(attendeeStart).toISOString() }],
      transcription_state: 'complete',
    });
    if (url.pathname === endpoint && request.method === 'POST') {
      const body = [];
      for await (const chunk of request) body.push(chunk);
      fixture.created = JSON.parse(Buffer.concat(body).toString());
      await fixture.holdCreate?.();
      if (fixture.createStatus === 503) return json(503, {});
      return json(201, details());
    }
    if (url.pathname === endpoint) {
      return json(200, { results: [
        { id: 'bot_other', state: 'joined_recording', meeting_url: 'https://meet.google.com/abc-defg-hij', deduplication_key: 'other-session' },
        { ...details(), ...fixture.created },
      ] });
    }
    const botPath = `${endpoint}/${attendeeBotId}`;
    if (url.pathname === botPath) return json(200, details());
    if (url.pathname === `${botPath}/transcript`) {
      await fixture.holdTranscript?.();
      return json(200, fixture.rows);
    }
    if (url.pathname === `${botPath}/leave` && request.method === 'POST') {
      fixture.leaves++;
      fixture.state = 'ended';
      return json(200, details());
    }
    if (url.pathname === `${botPath}/recording`) {
      return json(200, { url: `${fixture.baseUrl}/signed.mp4?signature=test`, start_timestamp_ms: attendeeStart });
    }
    if (url.pathname === '/signed.mp4') {
      await fixture.holdVideo?.();
      response.writeHead(200, { 'Content-Type': 'video/mp4' });
      response.write(fixture.video.subarray(0, 5));
      setImmediate(() => response.end(fixture.video.subarray(5)));
      return;
    }
    json(404, {});
  });
  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  fixture.baseUrl = `http://127.0.0.1:${provider.address().port}`;
  const vendrix = await setup(t, {
    attendee: { baseUrl: fixture.baseUrl, key: 'test-key', pollMs: 25, finalizeMs: 300 },
    ...options,
  });
  t.after(() => new Promise((resolve) => provider.close(resolve)));
  return { ...vendrix, fixture };
}

test('shows named Attendee captions and coaching, updates them in place and saves the MP4 and summary', async (t) => {
  const { url, recordingsDir, fixture } = await setupAttendee(t, {
    model: {
      name: 'groq', label: 'Groq', summaryInputChars: 6000,
      async generate({ input, json }) {
        if (!json) {
          assert.match(input.transcript, /Ana: O prazo de homologação nos preocupa\./);
          assert.match(input.transcript, /Bruno: Podemos revisar o cronograma\./);
          return 'Resumo da reunião com Ana e Bruno.';
        }
        assert.equal(input.opportunity, 'Piloto comercial');
        assert.equal(input.sources.some((source) => source.kind === 'signal'), false);
        const evidence = input.transcript.find((segment) => segment.speaker === 'Ana');
        return JSON.stringify({
          suggestion: { text: 'Qual prazo é viável?', evidenceIds: [evidence.id] },
          sentiment: { label: 'concern', segmentId: evidence.id },
        });
      },
    },
  });
  const { result: opportunity } = await memoryCall(url, { type: 'memory.saveOpportunity', name: 'Piloto comercial', context: 'Homologação em curso.' });
  const { socket, events } = await connect(url);
  const ready = await start(socket, true, PROTOCOL_VERSION, { ...attendeeStartMessage, opportunityId: opportunity.id });
  assert.equal(ready.botState, 'waiting_room');
  assert.equal(ready.captureMode, 'attendee');
  assert.equal(fixture.created.meeting_url, 'https://meet.google.com/abc-defg-hij');
  assert.equal(fixture.created.deduplication_key, ready.sessionId);
  assert.equal(fixture.created.recording_settings.format, 'mp4');
  assert.equal(fixture.created.transcription_settings.meeting_closed_captions.google_meet_language, 'pt-BR');

  const ana = caption('p1', 'Ana', 300, 'O prazo');
  fixture.rows = [ana, caption('p2', 'Bruno', 900, 'Podemos revisar o cronograma.')];
  const active = waitFor(socket, 'attendee.state', (event) => event.state === 'joined_recording');
  const interim = waitFor(socket, 'transcript.segment', ({ segment }) => segment.speakerName === 'Ana');
  fixture.state = 'joined_recording';
  await active;
  const { segment: first } = await interim;
  const updated = waitFor(socket, 'transcript.segment', ({ segment }) => segment.text.includes('homologação'));
  fixture.rows[0] = caption('p1', 'Ana', 300, 'O prazo de homologação nos preocupa.');
  const { segment: revision } = await updated;
  assert.equal(revision.id, first.id);
  const { analysis } = await waitFor(socket, 'coaching.analysis');
  assert.equal(analysis.sentiment.evidence.label, 'Ana');
  assert.equal(analysis.suggestion.evidence[0].id, revision.id);
  assert.ok(fixture.requests.some(({ query }) => query.startsWith('?updated_after=')));

  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  const { result } = await finished;
  assert.equal(result.status, 'completed');
  assert.equal(result.videoStatus, 'complete');
  assert.equal(result.transcription, 'complete');
  assert.equal(result.segmentCount, 2);
  assert.equal(result.summary, 'Resumo da reunião com Ana e Bruno.');
  assert.equal(fixture.leaves, 1);
  assert.equal(events.filter(({ type }) => type === 'transcript.segment').length, 3);
  assert.equal(fixture.requests.find(({ path }) => path === '/signed.mp4').authorization, undefined);
  assert.equal(fixture.requests[0].authorization, 'Token test-key');

  const directory = join(recordingsDir, ready.sessionId);
  assert.deepEqual(await readFile(join(directory, 'recording.mp4')), mp4Fixture);
  const metadata = JSON.parse(await readFile(join(directory, 'metadata.json'), 'utf8'));
  assert.deepEqual(metadata.bot, { id: attendeeBotId, state: 'ended' });
  assert.equal(metadata.artifacts.video, 'recording.mp4');
  assert.equal(metadata.artifacts.audio, undefined);
  const transcript = JSON.parse(await readFile(join(directory, 'transcript.json'), 'utf8'));
  assert.deepEqual(transcript.segments.map(({ speakerName, startMs }) => [speakerName, startMs]), [['Ana', 300], ['Bruno', 900]]);
  const note = await memoryCall(url, {
    type: 'memory.saveNote', opportunityId: opportunity.id, sessionId: ready.sessionId,
    segmentId: revision.id, text: 'Validar o prazo de homologação.',
  });
  assert.ok(note.result);
});

test('affirms the configured Attendee seller only once across caption revisions without a model', async (t) => {
  const { url, recordingsDir, fixture } = await setupAttendee(t, { sellerName: 'Bruno Lima' });
  fixture.state = 'joined_recording';
  fixture.rows = [
    caption('p1', 'Ana', 0, 'O prazo de homologação nos preocupa.'),
    caption('p3', 'Carla', 400, 'Qual é o prazo?'),
  ];
  const { socket, events } = await connect(url);
  const captions = waitFor(socket, 'transcript.segment', ({ segment }) => segment.speakerName === 'Carla');
  const ready = await start(socket, true, PROTOCOL_VERSION, attendeeStartMessage);
  assert.equal(ready.coachingLocal, true);
  assert.equal(ready.coachingProvider, null);
  await captions;

  const affirmation = waitFor(socket, 'coaching.analysis');
  fixture.rows.push(
    caption('p1', 'Ana', 1_000, 'Ainda não sabemos o prazo de homologação.'),
    caption('p2', 'Bruno Lima', 1_400, 'Qual é a data-limite?'),
  );
  const { analysis } = await affirmation;
  assert.equal(analysis.source, 'local');
  assert.equal(analysis.suggestion.kind, 'affirmation');
  assert.deepEqual(analysis.suggestion.evidence.map(({ label }) => label), ['Ana', 'Bruno Lima']);

  const revision = waitFor(socket, 'transcript.segment', ({ segment }) => segment.text === 'Qual é a data limite?');
  fixture.rows[3] = caption('p2', 'Bruno Lima', 1_400, 'Qual é a data limite?');
  await revision;
  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  await finished;
  assert.equal(events.filter(({ type }) => type === 'coaching.analysis').length, 1);
  const insights = JSON.parse(await readFile(join(recordingsDir, ready.sessionId, 'insights.json'), 'utf8'));
  assert.equal(insights.provider, null);
  assert.equal(insights.analyses[0].suggestion.kind, 'affirmation');
});

test('records with Attendee without requesting captions in recording mode', async (t) => {
  const { url, recordingsDir, fixture } = await setupAttendee(t);
  fixture.state = 'joined_recording';
  fixture.rows = [caption('p1', 'Ana', 300, 'Gravação de teste.')];
  const { socket } = await connect(url);
  const { sessionId, transcription } = await start(socket, true, PROTOCOL_VERSION, { ...attendeeStartMessage, sessionMode: 'recording' });
  assert.equal(transcription, 'disabled');
  assert.deepEqual(fixture.created.transcription_settings, { enabled: false });
  const finished = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  const { result } = await finished;
  assert.equal(result.transcription, 'disabled');
  assert.equal(result.videoStatus, 'complete');
  assert.ok(fixture.requests.every(({ path }) => !path.endsWith('/transcript')));
  assert.deepEqual((await readdir(join(recordingsDir, sessionId))).sort(), ['metadata.json', 'recording.mp4']);
});

test('does not call Attendee without consent or for a meeting outside Google Meet', async (t) => {
  const { url, recordingsDir, fixture } = await setupAttendee(t);
  for (const [consentConfirmed, fields] of [
    [false, attendeeStartMessage],
    [true, { ...attendeeStartMessage, meetingPath: 'https://example.org/abc-defg-hij' }],
  ]) {
    const { socket } = await connect(url);
    const issue = waitFor(socket, 'session.error');
    socket.send(JSON.stringify({ type: 'session.start', version: PROTOCOL_VERSION, consentConfirmed, ...fields }));
    await issue;
    await once(socket, 'close');
  }
  assert.deepEqual(fixture.requests, []);
  assert.deepEqual(await readdir(recordingsDir), []);
});

test('detects Attendee ending during a caption request and downloads the MP4 while fetching final captions', async (t) => {
  const { url, fixture } = await setupAttendee(t);
  const provider = new EventEmitter();
  const liveCaptions = Promise.withResolvers();
  const finalCaptions = Promise.withResolvers();
  const video = Promise.withResolvers();
  fixture.state = 'joined_recording';
  fixture.rows = [caption('p1', 'Ana', 300, 'Última fala.')];
  fixture.holdTranscript = () => {
    if (fixture.state === 'joined_recording') {
      provider.emit('live-captions');
      return liveCaptions.promise;
    }
    return finalCaptions.promise;
  };
  fixture.holdVideo = () => {
    provider.emit('video');
    return video.promise;
  };
  const { socket } = await connect(url);
  try {
    const liveRequested = once(provider, 'live-captions', { signal: AbortSignal.timeout(3_000) });
    await Promise.all([start(socket, true, PROTOCOL_VERSION, attendeeStartMessage), liveRequested]);
    const videoRequested = once(provider, 'video', { signal: AbortSignal.timeout(3_000) });
    fixture.state = 'ended';
    await videoRequested;

    const captionEvent = waitFor(socket, 'transcript.segment');
    finalCaptions.resolve();
    assert.equal((await captionEvent).segment.text, 'Última fala.');
    const finished = waitFor(socket, 'session.finished');
    video.resolve();
    const { result } = await finished;
    assert.equal(result.reason, 'attendee-ended');
    assert.equal(result.videoStatus, 'complete');
    assert.equal(result.transcription, 'complete');
  } finally {
    liveCaptions.resolve();
    finalCaptions.resolve();
    video.resolve();
  }
});

test('asks a newly created Attendee bot to leave after the client disconnects during creation', async (t) => {
  const { url, server, recordingsDir, fixture } = await setupAttendee(t);
  const posted = Promise.withResolvers();
  const release = Promise.withResolvers();
  fixture.holdCreate = () => {
    posted.resolve();
    return release.promise;
  };
  const { socket } = await connect(url);
  socket.send(JSON.stringify({ type: 'session.start', version: PROTOCOL_VERSION, consentConfirmed: true, ...attendeeStartMessage }));
  await posted.promise;
  socket.close();
  await once(socket, 'close');
  release.resolve();
  await server.close();
  assert.equal(fixture.leaves, 1);
  const [sessionId] = await readdir(recordingsDir);
  const metadata = JSON.parse(await readFile(join(recordingsDir, sessionId, 'metadata.json'), 'utf8'));
  assert.equal(metadata.reason, 'connection-lost');
  assert.equal(metadata.bot.id, attendeeBotId);
});

test('recovers an uncertain Attendee create response using only the bot for this session', async (t) => {
  const { url, fixture } = await setupAttendee(t);
  fixture.createStatus = 503;
  const { socket } = await connect(url);
  const { sessionId } = await start(socket, true, PROTOCOL_VERSION, attendeeStartMessage);
  const done = waitFor(socket, 'session.finished');
  socket.send(JSON.stringify({ type: 'session.end', reason: 'manual' }));
  await done;
  const creations = fixture.requests.filter(({ method, path }) => method === 'POST' && path === '/api/v1/bots');
  assert.equal(creations.length, 1);
  assert.equal(fixture.requests.find(({ path, method }) => path === '/api/v1/bots' && method === 'GET').query,
    `?deduplication_key=${sessionId}`);
  assert.equal(fixture.leaves, 1);
  assert.equal(fixture.requests.some(({ path }) => path.includes('bot_other')), false);
});

test('finalizes automatically when Attendee ends and keeps the transcript if the MP4 is invalid', async (t) => {
  const { url, recordingsDir, fixture } = await setupAttendee(t);
  fixture.video = Buffer.from('<html>missing</html>');
  fixture.rows = [caption('p1', 'Ana', 300, 'Proposta revisada.')];
  const { socket } = await connect(url);
  const { sessionId } = await start(socket, true, PROTOCOL_VERSION, attendeeStartMessage);
  const finished = waitFor(socket, 'session.finished');
  fixture.state = 'ended';
  const { result } = await finished;
  assert.equal(result.reason, 'attendee-ended');
  assert.equal(result.status, 'interrupted');
  assert.equal(result.videoStatus, 'missing');
  assert.equal(result.transcription, 'complete');
  assert.equal(result.segmentCount, 1);
  assert.equal(fixture.leaves, 0);
  const files = await readdir(join(recordingsDir, sessionId));
  assert.deepEqual(files.sort(), ['insights.json', 'metadata.json', 'transcript.json']);
});
