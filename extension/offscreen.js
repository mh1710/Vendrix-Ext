import { MAX_VIDEO_CHUNK_BYTES, PARTICIPANT_ROLES, PROTOCOL_VERSION, SAMPLE_RATE, STREAM_URL, TRANSCRIPT_HISTORY_LIMIT, VIDEO_PACKET } from './protocol.js';

const BUFFER_LIMIT = 2 * 1024 * 1024;
const VIDEO_TAG = Uint8Array.of(VIDEO_PACKET);
const BOT_FINAL_STATES = new Set(['leaving', 'post_processing', 'ended', 'fatal_error', 'data_deleted']);
let current;
let state = { phase: 'idle' };
const segments = new Map();
const partials = new Map();

function publish(type, payload) {
  chrome.runtime.sendMessage({ target: 'views', type, ...payload }).catch(() => {});
}

function update(fields) {
  state = { ...state, ...fields };
  publish('state', { state });
}

function stopTracks(session) {
  for (const stream of session.streams) stream.getTracks().forEach((track) => track.stop());
  session.streams.length = 0;
}

function releaseMedia(session) {
  session.worklet?.port.close();
  if (session.videoRecorder && session.videoRecorder.state !== 'inactive') session.videoRecorder.stop();
  stopTracks(session);
  for (const context of session.contexts) context.close().catch(() => {});
  session.contexts.length = 0;
}

function settle(session, fields) {
  if (current !== session) return;
  current = null;
  clearTimeout(session.startTimer);
  clearTimeout(session.flushTimer);
  clearTimeout(session.finishTimer);
  releaseMedia(session);
  partials.clear();
  session.socket?.close();
  update({ peaks: [0, 0], ...fields });
}

function fail(session, message) {
  settle(session, { phase: 'error', message });
}

function waitForFinish(session) {
  if (session.finishTimer) return;
  session.finishTimer = setTimeout(() => {
    fail(session, 'O servidor demorou para responder. Confira os arquivos da sessão no servidor.');
  }, session.captureMode === 'attendee' ? 360_000 : 50_000);
}

function endTransmission(session, reason) {
  if (current !== session || session.ended) return;
  session.ended = true;
  clearTimeout(session.flushTimer);
  releaseMedia(session);
  if (session.socket?.readyState !== WebSocket.OPEN) {
    fail(session, 'A conexão caiu. O servidor preserva os dados recebidos até a interrupção.');
    return;
  }
  session.socket.send(JSON.stringify({ type: 'session.end', reason }));
  waitForFinish(session);
}

function stop(session, reason) {
  if (current !== session || !session) return;
  if (state.phase === 'starting') {
    const message = session.captureMode === 'attendee'
      ? 'Solicitação cancelada. O servidor vai retirar o bot caso ele tenha sido criado.'
      : 'A captura foi cancelada antes de começar.';
    fail(session, message);
    return;
  }
  if (state.phase === 'finishing') {
    if (reason === 'backpressure' || reason === 'tab-changed') endTransmission(session, reason);
    else if (reason !== 'manual') {
      session.stopReason = reason;
      session.audioFlushed = true;
      stopTracks(session);
      finishIfFlushed(session);
    }
    return;
  }
  update({ phase: 'finishing', peaks: [0, 0] });
  session.stopReason = reason;
  if (session.captureMode === 'attendee' || reason === 'backpressure' || reason === 'tab-changed') {
    endTransmission(session, reason);
    return;
  }
  session.flushTimer = setTimeout(() => endTransmission(session, 'flush-timeout'), 3_000);
  if (reason === 'manual') {
    session.worklet.port.postMessage('flush');
  } else {
    session.audioFlushed = true;
  }
  if (session.videoRecorder.state !== 'inactive') session.videoRecorder.stop();
  if (reason !== 'manual') stopTracks(session);
  finishIfFlushed(session);
}

function finishIfFlushed(session) {
  if (session.audioFlushed && session.videoFlushed) endTransmission(session, session.stopReason);
}

function handleServer(session, event) {
  if (current !== session) return;
  switch (event.type) {
    case 'session.ready':
      session.ready(event);
      break;
    case 'session.progress':
      update({ durationMs: event.durationMs, signals: event.signals });
      break;
    case 'session.participants':
      update({
        participants: event.participants, participantWarning: null,
        ...(event.rolesChanged ? { suggestion: null, sentiment: null } : {}),
      });
      break;
    case 'session.participantError':
      update({ participantWarning: event.message });
      break;
    case 'session.commercial':
      update({ commercial: event.commercial });
      break;
    case 'session.material':
      update({ material: event.material });
      break;
    case 'session.development':
      update({ development: event.development, developmentWarning: null });
      break;
    case 'session.developmentError':
      update({ developmentWarning: event.message });
      break;
    case 'session.finalizing':
      update({ phase: 'finishing' });
      waitForFinish(session);
      break;
    case 'attendee.state':
      if (BOT_FINAL_STATES.has(event.state)) {
        update({ botState: event.state, phase: 'finishing' });
        waitForFinish(session);
      } else {
        update({ botState: event.state });
      }
      break;
    case 'coaching.analysis': {
      const { id, suggestion, sentiment, source } = event.analysis;
      const fields = {};
      if (suggestion) fields.suggestion = { ...suggestion, id };
      if (sentiment) fields.sentiment = { ...sentiment, id };
      if (source !== 'local') fields.coachingWarning = null;
      update(fields);
      break;
    }
    case 'coaching.warning':
      update({ coachingWarning: event.message });
      break;
    case 'transcript.segment': {
      const { segment } = event;
      if (segment.final) {
        segments.set(segment.id, segment);
        if (segments.size > TRANSCRIPT_HISTORY_LIMIT) segments.delete(segments.keys().next().value);
        partials.delete(segment.track);
      } else {
        partials.set(segment.track, segment);
      }
      publish('segment', { segment });
      if (event.revised) {
        const quotes = (source) => source?.kind === 'transcript' && source.id === segment.id;
        const suggestion = state.suggestion?.evidence.some(quotes) ? null : state.suggestion;
        const sentiment = quotes(state.sentiment?.evidence) ? null : state.sentiment;
        if (suggestion !== state.suggestion || sentiment !== state.sentiment) update({ suggestion, sentiment });
      }
      break;
    }
    case 'session.warning':
      update({ warning: event.message });
      break;
    case 'session.finished':
      settle(session, { phase: 'finished', result: event.result, durationMs: event.result.durationMs });
      break;
    case 'session.error':
      fail(session, event.message);
      break;
  }
}

function prepareSocket(session) {
  const socket = new WebSocket(STREAM_URL);
  session.socket = socket;
  return new Promise((resolve, reject) => {
    session.ready = resolve;
    socket.addEventListener('open', () => {
      const message = {
        type: 'session.start', version: PROTOCOL_VERSION, consentConfirmed: true, opportunityId: session.opportunityId,
        sessionMode: session.sessionMode, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        sellerId: session.sellerId, meetingProfile: session.meetingProfile,
      };
      if (session.captureMode === 'attendee') Object.assign(message, { captureMode: 'attendee', meetingPath: session.path });
      socket.send(JSON.stringify(message));
    });
    socket.addEventListener('message', ({ data }) => handleServer(session, JSON.parse(data)));
    socket.addEventListener('close', () => {
      const message = state.sessionId
        ? 'A conexão com o servidor caiu. Confira os arquivos da sessão.'
        : 'Não foi possível conectar. Inicie o servidor local da Vendrix e tente novamente.';
      reject(new Error(message));
      fail(session, message);
    });
  });
}

async function useStream(session, request) {
  const stream = await request;
  if (current !== session) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('Captura encerrada.');
  }
  session.streams.push(stream);
  for (const track of stream.getTracks()) {
    track.addEventListener('ended', () => stop(session, 'track-ended'), { once: true });
  }
  return stream;
}

function canSend(session, bytes) {
  if (session.socket.readyState !== WebSocket.OPEN) return false;
  if (session.socket.bufferedAmount + bytes > BUFFER_LIMIT) {
    update({ warning: 'A conexão ficou lenta demais para enviar a gravação.' });
    stop(session, 'backpressure');
    return false;
  }
  return true;
}

function sendAudio(session, { data }) {
  if (current !== session || session.ended) return;
  if (data.type === 'flushed') {
    session.audioFlushed = true;
    finishIfFlushed(session);
    return;
  }
  if (session.audioFlushed || !canSend(session, data.block.byteLength)) return;
  session.socket.send(data.block);
  const now = performance.now();
  if (state.phase === 'recording' && now - session.lastMeterUpdate >= 200) {
    session.lastMeterUpdate = now;
    state = { ...state, peaks: data.peaks };
    publish('levels', { peaks: state.peaks });
  }
}

function prepareVideo(session, meet) {
  const tracks = meet.getVideoTracks();
  if (!tracks.length) throw new Error('A aba do Meet não forneceu vídeo.');
  const recorder = new MediaRecorder(new MediaStream(tracks), {
    mimeType: 'video/webm;codecs=vp8',
    videoBitsPerSecond: 800_000,
  });
  recorder.addEventListener('dataavailable', ({ data }) => {
    if (current !== session || session.ended || data.size === 0) return;
    const packetCount = Math.ceil(data.size / MAX_VIDEO_CHUNK_BYTES);
    if (!canSend(session, data.size + packetCount)) return;
    for (let offset = 0; offset < data.size; offset += MAX_VIDEO_CHUNK_BYTES) {
      session.socket.send(new Blob([VIDEO_TAG, data.slice(offset, offset + MAX_VIDEO_CHUNK_BYTES)]));
    }
  });
  recorder.addEventListener('stop', () => {
    if (current !== session || session.ended) return;
    session.videoFlushed = true;
    if (state.phase === 'recording') stop(session, 'track-ended');
    else finishIfFlushed(session);
  });
  recorder.addEventListener('error', () => stop(session, 'video-error'));
  return recorder;
}

async function start({ tabId, path, streamId, opportunityId, sellerId, meetingProfile, captureMode = 'browser', sessionMode }) {
  if (current) throw new Error('Já existe uma captura ativa.');
  const session = { tabId, path, opportunityId, sellerId, meetingProfile, captureMode, sessionMode, streams: [], contexts: [], lastMeterUpdate: 0 };
  current = session;
  segments.clear();
  partials.clear();
  state = { phase: 'idle' };
  update({ phase: 'starting', captureMode, sessionMode });
  if (captureMode === 'attendee') {
    session.startTimer = setTimeout(() => fail(session, 'O servidor demorou para responder ao pedido de entrada do bot.'), 25_000);
    try {
      const ready = await prepareSocket(session);
      if (current !== session) return;
      clearTimeout(session.startTimer);
      update({
        phase: 'recording', sessionId: ready.sessionId, botState: ready.botState, transcription: ready.transcription,
        sessionMode: ready.sessionMode ?? sessionMode, participants: ready.participants,
        commercial: ready.commercial,
        development: ready.development, sellers: ready.sellers,
        opportunity: ready.opportunity, coachingLocal: ready.coachingLocal, coachingProvider: ready.coachingProvider,
      });
    } catch (error) {
      fail(session, error.message);
    }
    return;
  }
  session.startTimer = setTimeout(() => fail(session, 'A captura não iniciou. Verifique o microfone e o servidor local.'), 15_000);

  let stage = 'áudio e vídeo da aba';
  try {
    const meet = await useStream(session, navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: { mandatory: {
        chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxWidth: 1280, maxHeight: 720, maxFrameRate: 15,
      } },
    }));
    const playback = new AudioContext();
    session.contexts.push(playback);
    playback.createMediaStreamSource(meet).connect(playback.destination);
    await playback.resume();
    if (current !== session) return;

    stage = 'microfone';
    const mic = await useStream(session, navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      video: false,
    }));
    stage = 'processamento de áudio';
    const audio = new AudioContext({ sampleRate: SAMPLE_RATE, sinkId: { type: 'none' } });
    session.contexts.push(audio);
    await audio.resume();
    stage = 'carregamento do processador de áudio';
    await audio.audioWorklet.addModule(chrome.runtime.getURL('pcm-worklet.js'));
    if (current !== session) return;

    stage = 'preparação do vídeo';
    session.videoRecorder = prepareVideo(session, meet);
    stage = 'conexão com o servidor';
    const ready = await prepareSocket(session);
    if (current !== session) return;
    const worklet = new AudioWorkletNode(audio, 'vendrix-pcm', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 1, channelCountMode: 'explicit',
    });
    session.worklet = worklet;
    worklet.port.onmessage = (event) => sendAudio(session, event);
    worklet.onprocessorerror = () => stop(session, 'audio-error');
    audio.createMediaStreamSource(mic).connect(worklet, 0, 0);
    audio.createMediaStreamSource(meet).connect(worklet, 0, 1);
    worklet.connect(audio.destination);
    stage = 'gravação de vídeo';
    session.videoRecorder.start(500);
    clearTimeout(session.startTimer);
    update({
      phase: 'recording', sessionId: ready.sessionId, transcription: ready.transcription,
      sessionMode: ready.sessionMode ?? sessionMode, participants: ready.participants,
      commercial: ready.commercial,
      development: ready.development, sellers: ready.sellers,
      opportunity: ready.opportunity, coachingLocal: ready.coachingLocal, coachingProvider: ready.coachingProvider,
    });
  } catch (error) {
    console.warn(`Falha na captura Vendrix (${stage}).`, error);
    const message = error.name === 'NotAllowedError'
      ? 'Acesso ao microfone ou à aba negado. Autorize o microfone e abra a Vendrix pelo ícone na aba do Meet.'
      : `Não foi possível iniciar a captura (${stage}). Verifique as permissões do Chrome e o servidor local.`;
    fail(session, message);
  }
}

function setParticipantRole({ sessionId, speakerId, role }) {
  if (state.sessionId !== sessionId || state.phase !== 'recording' || current?.socket?.readyState !== WebSocket.OPEN ||
    !state.participants?.some(({ id }) => id === speakerId) || !PARTICIPANT_ROLES.includes(role)) {
    return { error: 'O papel só pode ser alterado para um participante da sessão ativa.' };
  }
  current.socket.send(JSON.stringify({ type: 'session.participantRole', speakerId, role }));
  return {};
}

function sendDevelopmentControl(sessionId, type, fields) {
  if (state.sessionId !== sessionId || state.phase !== 'recording' || current?.socket?.readyState !== WebSocket.OPEN || !state.development) {
    return { error: 'A orientação só pode ser atualizada na sessão ativa.' };
  }
  current.socket.send(JSON.stringify({ type, ...fields }));
  return {};
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab) return;
  switch (message.type) {
    case 'snapshot':
      respond({ state, segments: [...segments.values(), ...partials.values()] });
      break;
    case 'start':
      start(message).then(() => respond({ state }), (error) => respond({ error: error.message }));
      return true;
    case 'stop':
      stop(current, 'manual');
      respond({ state });
      break;
    case 'participant.role':
      respond(setParticipantRole(message));
      break;
    case 'participant.seller':
      respond(sendDevelopmentControl(message.sessionId, 'session.participantSeller', { speakerId: message.speakerId, sellerId: message.sellerId }));
      break;
    case 'meeting.profile':
      respond(sendDevelopmentControl(message.sessionId, 'session.meetingProfile', { profile: message.profile }));
      break;
    case 'development.shown':
      respond(sendDevelopmentControl(message.sessionId, 'session.developmentShown', { id: message.id }));
      break;
    case 'tab.changed':
      if (current?.tabId === message.tabId && current.path !== message.path) stop(current, 'tab-changed');
      respond({ state });
      break;
  }
});
