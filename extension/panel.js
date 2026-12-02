import { speakerLabel, TRANSCRIPT_HISTORY_LIMIT } from './protocol.js';
import { bindMemoryPanel } from './memory-panel.js';
import { bindCoachingPanel } from './coaching-panel.js';

const elements = Object.fromEntries([
  'phase', 'elapsed', 'mic-level', 'meet-level', 'setup', 'meet-hint', 'authorize', 'consent',
  'start', 'stop', 'notice', 'outcome', 'result', 'summary', 'transcript-hint', 'segments', 'detach', 'float', 'window-status',
  'capture-mode', 'capture-hint', 'consent-label', 'video-info', 'audio-channels', 'audio-signals',
].map((id) => [id, document.getElementById(id)]));
const sourceWindow = new URLSearchParams(location.search).get('window');
const detached = sourceWindow !== null && /^\d+$/.test(sourceWindow);
const windowId = detached ? Number(sourceWindow) : (await chrome.windows.getCurrent()).id;
const offscreenUrl = chrome.runtime.getURL('offscreen.html');
const finalSegments = new Map();
const partialSegments = new Map();
const phaseLabels = {
  idle: 'Aguardando reunião', starting: 'Iniciando captura', recording: 'Gravação em andamento',
  finishing: 'Processando a sessão', finished: 'Sessão salva', error: 'Captura interrompida',
};
const botLabels = {
  waiting_room: 'Admita o bot no Meet',
  joined_not_recording: 'Bot na reunião, aguardando a gravação',
  joined_recording: 'Bot gravando a reunião',
  joined_recording_paused: 'Gravação do bot pausada',
  joined_recording_permission_denied: 'Permissão de gravação negada no Meet',
};
let state = { phase: 'idle' };
let meeting = null;
let micGranted = false;
let pending = false;
let formError;
const memory = bindMemoryPanel(formatTime);
const renderCoaching = bindCoachingPanel(formatTime);

function request(type, fields = {}) {
  return chrome.runtime.sendMessage({ target: 'worker', type, windowId, ...fields });
}

function formatTime(milliseconds = 0) {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function renderControls() {
  const locked = ['starting', 'recording', 'finishing'].includes(state.phase);
  const usesBot = (locked ? state.captureMode : elements['capture-mode'].value) === 'attendee';
  memory.hideDuringCapture(locked);
  elements.setup.hidden = locked;
  elements.start.hidden = locked;
  elements.start.disabled = locked || pending || !meeting || (!usesBot && !micGranted) || !elements.consent.checked;
  elements.start.textContent = usesBot ? 'Enviar bot para a reunião' : 'Iniciar gravação';
  elements.stop.hidden = !locked;
  elements.stop.disabled = state.phase === 'finishing';
  elements.stop.textContent = state.phase === 'starting' ? 'Cancelar captura'
    : usesBot && state.botState !== 'joined_recording' ? 'Retirar bot' : 'Encerrar gravação';
  elements.authorize.hidden = usesBot || micGranted;
  elements['audio-channels'].hidden = usesBot;
  elements['audio-signals'].hidden = state.captureMode === 'attendee';
  elements['video-info'].textContent = usesBot ? 'O Attendee grava áudio e vídeo da reunião em um MP4.'
    : 'A gravação inclui o vídeo exibido na aba do Meet.';
  elements['capture-hint'].textContent = usesBot
    ? 'Admita o bot na reunião. A transcrição usa as legendas do Meet em português do Brasil.'
    : 'O mudo do Meet não desliga o microfone da Vendrix.';
  elements['consent-label'].textContent = usesBot
    ? 'Todos concordaram com a gravação e o processamento do áudio e do vídeo pelo Attendee e pela Vendrix.'
    : 'Todos concordaram com a gravação e o processamento do áudio e do vídeo da reunião.';
  elements['meet-hint'].textContent = meeting
    ? 'Use a Vendrix depois de entrar na reunião.'
    : 'Abra uma aba de reunião do Google Meet.';
}

function renderState() {
  const usesBot = state.captureMode === 'attendee';
  const recordingBot = usesBot && state.phase === 'recording';
  elements.phase.dataset.phase = recordingBot && state.botState !== 'joined_recording' ? 'starting' : state.phase;
  const phase = recordingBot ? botLabels[state.botState] ?? 'Bot solicitando entrada'
    : usesBot && state.phase === 'finished' && state.result?.status === 'interrupted' ? 'Sessão processada com pendências'
    : phaseLabels[state.phase];
  if (elements.phase.textContent !== phase) elements.phase.textContent = phase;
  elements.elapsed.textContent = formatTime(state.durationMs);
  elements['mic-level'].value = state.peaks?.[0] ?? 0;
  elements['meet-level'].value = state.peaks?.[1] ?? 0;
  const notice = formError || state.message || state.warning;
  elements.notice.hidden = !notice;
  if (elements.notice.textContent !== (notice ?? '')) elements.notice.textContent = notice ?? '';
  renderControls();
  renderCoaching(state);

  const result = state.result;
  memory.review(result, finalSegments);
  elements.outcome.hidden = !result;
  if (result) {
    const status = usesBot ? '' : result.status === 'completed' ? 'Áudio salvo' : 'Áudio parcial salvo';
    const transcript = { disabled: 'transcrição desativada', missing: 'transcrição indisponível' }[result.transcription]
      ?? `${result.segmentCount} ${result.segmentCount === 1 ? 'trecho' : 'trechos'}${result.transcription === 'partial' ? ' (transcrição parcial)' : ''}`;
    const summaryStatus = {
      failed: 'resumo indisponível', disabled: 'resumo desativado', 'no-transcript': 'resumo sem dados',
    }[result.summaryStatus];
    const videoLabels = usesBot
      ? { complete: 'MP4 salvo', partial: 'MP4 parcial salvo', missing: 'MP4 indisponível' }
      : { complete: 'vídeo salvo', partial: 'vídeo parcial salvo', missing: 'vídeo indisponível' };
    const videoStatus = videoLabels[result.videoStatus];
    elements.result.textContent = [status, videoStatus, transcript, summaryStatus, `Sessão ${result.sessionId}`].filter(Boolean).join(' · ');
    elements.summary.hidden = !result.summary;
    elements.summary.textContent = result.summary ?? '';
  }
  if (!finalSegments.size && !partialSegments.size) {
    elements['transcript-hint'].textContent = state.transcription === 'disabled'
      ? 'Servidor em modo de gravação. Configure a transcrição no servidor.'
      : 'As falas aparecem aqui durante a reunião.';
  }
}

function renderSegments() {
  const list = elements.segments;
  const stickToBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 42;
  const items = [...finalSegments.values(), ...partialSegments.values()].sort((a, b) => a.startMs - b.startMs);
  const fragment = document.createDocumentFragment();

  for (const segment of items) {
    const item = document.createElement('li');
    item.dataset.partial = String(!segment.final);
    const header = document.createElement('div');
    header.className = 'line-header';
    const speaker = document.createElement('span');
    speaker.className = 'speaker';
    speaker.textContent = speakerLabel(segment.speakerId, segment.speakerName);
    const time = document.createElement('span');
    time.className = 'timestamp';
    time.textContent = formatTime(segment.startMs);
    header.append(speaker, time);
    const words = document.createElement('p');
    words.textContent = segment.text;
    item.append(header, words);
    fragment.append(item);
  }

  list.replaceChildren(fragment);
  elements['transcript-hint'].hidden = items.length > 0;
  memory.review(state.result, finalSegments);
  if (stickToBottom) list.scrollTop = list.scrollHeight;
}

function applyState(next) {
  if (next.phase === 'starting' && state.phase !== 'starting') {
    finalSegments.clear();
    partialSegments.clear();
    elements.consent.checked = false;
    renderSegments();
  }
  if (['finished', 'error'].includes(next.phase)) {
    partialSegments.clear();
    renderSegments();
  }
  state = next;
  renderState();
}

function addSegment(segment) {
  if (segment.final) {
    partialSegments.delete(segment.track);
    finalSegments.set(segment.id, segment);
    if (finalSegments.size > TRANSCRIPT_HISTORY_LIMIT) finalSegments.delete(finalSegments.keys().next().value);
  } else {
    partialSegments.set(segment.track, segment);
  }
}

async function refreshMeeting() {
  const previous = meeting;
  try {
    meeting = (await request('meeting')).meeting;
  } catch {
    meeting = null;
  }
  if (previous?.tabId !== meeting?.tabId || previous?.path !== meeting?.path) elements.consent.checked = false;
  renderControls();
}

function windowStatus(text = '') {
  elements['window-status'].textContent = text;
  elements['window-status'].hidden = !text;
}

elements.detach.hidden = detached;
elements.float.hidden = !detached || !window.documentPictureInPicture;
elements.authorize.href = chrome.runtime.getURL('microphone.html');

elements.detach.addEventListener('click', async () => {
  elements.detach.disabled = true;
  windowStatus();
  try {
    const response = await request('detach');
    if (response.error) throw new Error(response.error);
  } catch {
    windowStatus('Não foi possível destacar o painel. Tente novamente.');
  } finally {
    elements.detach.disabled = false;
  }
});

elements.float.addEventListener('click', async () => {
  const pictureInPicture = window.documentPictureInPicture;
  if (pictureInPicture.window) {
    pictureInPicture.window.close();
    return;
  }
  elements.float.disabled = true;
  const content = document.querySelector('main');
  try {
    const floating = await pictureInPicture.requestWindow({ width: 390, height: 575 });
    floating.document.title = 'Vendrix · Copiloto';
    floating.document.documentElement.lang = document.documentElement.lang;
    const stylesheet = floating.document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = chrome.runtime.getURL('panel.css');
    floating.document.head.append(stylesheet);
    floating.document.body.append(content);
    elements.float.textContent = 'Voltar para esta janela';
    windowStatus('O copiloto está na janela flutuante. Mantenha esta janela aberta.');
    floating.addEventListener('pagehide', () => {
      document.body.append(content);
      elements.float.textContent = 'Manter no topo';
      windowStatus();
    }, { once: true });
  } catch {
    windowStatus('O Chrome não abriu o modo no topo. O painel continua disponível nesta janela.');
  } finally {
    elements.float.disabled = false;
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.url !== offscreenUrl || message.target !== 'views') return;
  if (message.type === 'state') applyState(message.state);
  if (message.type === 'segment') {
    addSegment(message.segment);
    renderSegments();
  }
});

elements.consent.addEventListener('change', renderControls);
elements['capture-mode'].addEventListener('change', () => {
  elements.consent.checked = false;
  renderControls();
});
elements.start.addEventListener('click', async () => {
  if (memory.busy) {
    formError = 'Aguarde a memória comercial carregar ou terminar de salvar.';
    renderState();
    return;
  }
  pending = true;
  formError = null;
  renderState();
  try {
    const response = await request('start', {
      consentConfirmed: elements.consent.checked, meeting, opportunityId: memory.opportunityId,
      captureMode: elements['capture-mode'].value,
    });
    if (response.error) formError = response.error;
  } catch {
    formError = 'A Vendrix não conseguiu iniciar a sessão. Reabra o painel e tente novamente.';
  } finally {
    pending = false;
    renderState();
  }
});
elements.stop.addEventListener('click', async () => {
  try {
    await request('stop');
  } catch {
    formError = 'Não foi possível enviar o comando ao Chrome. Feche a aba do Meet para interromper a captura.';
    renderState();
  }
});

chrome.tabs.onActivated.addListener((tab) => { if (tab.windowId === windowId) refreshMeeting(); });
chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (tab.active && tab.windowId === windowId && (change.url || change.status === 'complete')) refreshMeeting();
});

const microphone = await navigator.permissions.query({ name: 'microphone' });
function refreshMicrophone() {
  micGranted = microphone.state === 'granted';
  renderControls();
}
microphone.addEventListener('change', refreshMicrophone);
window.addEventListener('focus', refreshMicrophone);
refreshMicrophone();
refreshMeeting();

try {
  const snapshot = await request('snapshot');
  const initializing = state.phase === 'idle';
  if (snapshot.state && initializing) applyState(snapshot.state);
  if (state.sessionId && state.sessionId === snapshot.state?.sessionId) {
    const merged = new Map();
    for (const segment of snapshot.segments) {
      if (segment.final) merged.set(segment.id, segment);
      else if (initializing && state.phase === 'recording' && !partialSegments.has(segment.track)) {
        partialSegments.set(segment.track, segment);
      }
    }
    for (const [id, segment] of finalSegments) merged.set(id, segment);
    const recent = [...merged.values()].sort((a, b) => a.startMs - b.startMs).slice(-TRANSCRIPT_HISTORY_LIMIT);
    finalSegments.clear();
    for (const segment of recent) finalSegments.set(segment.id, segment);
    renderSegments();
  }
} catch {
  formError = 'Não foi possível consultar a captura. Reabra o painel.';
  renderState();
}
