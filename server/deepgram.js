import WebSocket from 'ws';
import { SAMPLE_RATE } from '../extension/protocol.js';

const PROVIDER_BUFFER_LIMIT = SAMPLE_RATE * 2 * 5;

function speakerId(track, word) {
  if (track === 'mic') return 'local';
  return Number.isSafeInteger(word?.speaker) && word.speaker >= 0 ? `remote-${word.speaker}` : 'remote-unknown';
}

function milliseconds(seconds) {
  return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : 0;
}

export function readSegments(result, track) {
  if (result.type !== 'Results') return [];
  const alternative = result.channel?.alternatives?.[0];
  const text = alternative?.transcript?.trim();
  if (!text) return [];
  const words = (alternative.words ?? []).filter((word) => word.punctuated_word || word.word);
  const final = result.is_final === true;
  const startMs = milliseconds(result.start);
  const endMs = startMs + milliseconds(result.duration);

  if (!final || !words.length) {
    const oneSpeaker = words.every((word) => speakerId(track, word) === speakerId(track, words[0]));
    return [{ track, speakerId: speakerId(track, oneSpeaker ? words[0] : null), startMs, endMs, text, final }];
  }

  const segments = [];
  for (const word of words) {
    const speaker = speakerId(track, word);
    const text = word.punctuated_word || word.word;
    const endMs = milliseconds(word.end);
    const previous = segments.at(-1);
    if (previous?.speakerId === speaker) {
      previous.text += ` ${text}`;
      previous.endMs = Math.max(previous.endMs, endMs);
    } else {
      const startMs = milliseconds(word.start);
      segments.push({ track, speakerId: speaker, startMs, endMs: Math.max(startMs, endMs), text, final });
    }
  }
  return segments;
}

export function openDeepgramTrack({ key, track, onSegment, onIssue }) {
  const url = new URL('wss://api.deepgram.com/v1/listen');
  url.search = new URLSearchParams({
    model: 'nova-3', language: 'pt-BR', encoding: 'linear16', sample_rate: String(SAMPLE_RATE),
    channels: '1', punctuate: 'true', interim_results: 'true', endpointing: '450',
  });
  if (track === 'meet') url.searchParams.set('diarize_model', 'v1');

  const socket = new WebSocket(url, { headers: { Authorization: `Token ${key}` }, handshakeTimeout: 5_000 });
  const pending = [];
  let pendingBytes = 0;
  let failed = false;
  let closing = false;
  let closeTimer;
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });

  function report(message) {
    if (failed) return;
    failed = true;
    pending.length = 0;
    onIssue(message);
  }

  function closeStream() {
    socket.send(JSON.stringify({ type: 'CloseStream' }));
  }

  socket.on('open', () => {
    for (const pcm of pending) socket.send(pcm);
    pending.length = 0;
    pendingBytes = 0;
    if (closing) closeStream();
  });

  socket.on('message', (data) => {
    try {
      for (const segment of readSegments(JSON.parse(data.toString()), track)) onSegment(segment);
    } catch {
      report('O serviço de transcrição retornou um resultado inválido.');
      socket.terminate();
    }
  });

  socket.on('error', () => report('Falha na conexão com o serviço de transcrição. Verifique a chave e o acesso ao provedor.'));
  socket.on('close', (code) => {
    clearTimeout(closeTimer);
    if (!closing || code !== 1000) report('O serviço de transcrição encerrou antes de concluir a trilha.');
    resolveClosed();
  });

  return {
    write(pcm) {
      if (failed || closing) return;
      if (pendingBytes + socket.bufferedAmount + pcm.length > PROVIDER_BUFFER_LIMIT) {
        report('O serviço de transcrição não acompanhou o envio de áudio.');
        socket.terminate();
      } else if (socket.readyState === WebSocket.OPEN) {
        socket.send(pcm);
      } else if (socket.readyState === WebSocket.CONNECTING) {
        pending.push(pcm);
        pendingBytes += pcm.length;
      }
    },
    finish() {
      if (closing || socket.readyState === WebSocket.CLOSED) return closed;
      closing = true;
      if (socket.readyState === WebSocket.OPEN) closeStream();
      closeTimer = setTimeout(() => {
        report('O serviço de transcrição não devolveu os últimos trechos a tempo.');
        socket.terminate();
      }, 8_000);
      return closed;
    },
  };
}
