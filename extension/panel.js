import { MEETING_PROFILES, PORTAL_URL, TRANSCRIPT_HISTORY_LIMIT } from './protocol.js';
import { bindMemoryPanel } from './memory-panel.js';
import { bindCoachingPanel } from './coaching-panel.js';
import { bindCommercialPanel } from './commercial-panel.js';
import { bindTranscriptPanel } from './transcript-panel.js';
import { bindParticipantsPanel } from './participants-panel.js';
import { bindSellerPanel } from './seller-panel.js';
import { bindDevelopmentPanel, meetingProfileOptions } from './development-panel.js';

const elements = Object.fromEntries([
  'phase', 'elapsed', 'mic-level', 'meet-level', 'setup', 'meet-hint', 'authorize', 'consent',
  'start', 'stop', 'notice', 'outcome', 'result', 'summary', 'transcript-hint', 'segments', 'detach', 'float', 'window-status',
  'capture-mode', 'capture-hint', 'consent-label', 'video-info', 'audio-channels', 'audio-signals',
  'home', 'home-title', 'home-meeting', 'home-back', 'capture', 'capture-title', 'participants', 'transcript', 'commercial', 'coaching',
  'meeting-profile', 'profile-setup',
  'portal-link', 'open-meeting',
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
const modes = {
  recording: { title: 'Gravação', start: 'Iniciar gravação', consent: 'com a gravação do áudio e do vídeo' },
  transcription: { title: 'Transcrição', start: 'Iniciar transcrição', consent: 'com a gravação e a transcrição da reunião' },
  analysis: { title: 'Análise em tempo real', start: 'Iniciar análise', consent: 'com a gravação, a transcrição e a análise da reunião' },
};
const activePhases = ['starting', 'recording', 'finishing'];
const idleState = { phase: 'idle' };
let state = idleState;
let selectedMode = null;
let meeting = null;
let micGranted = false;
let pending = false;
let formError;
let transcriptFrame;
const memory = bindMemoryPanel(formatTime);
const sellers = bindSellerPanel(formatTime);
const renderCoaching = bindCoachingPanel(formatTime);
const renderCommercial = bindCommercialPanel(elements.commercial, formatTime);
const renderSegments = bindTranscriptPanel(elements.segments, elements['transcript-hint'], formatTime);
const renderParticipants = bindParticipantsPanel(
  (sessionId, speakerId, role) => updateSession('participant.role', { sessionId, speakerId, role }),
  (sessionId, speakerId, sellerId) => updateSession('participant.seller', { sessionId, speakerId, sellerId }),
);
const renderDevelopment = bindDevelopmentPanel(formatTime,
  (sessionId, profile) => updateSession('meeting.profile', { sessionId, profile }),
  (sessionId, id) => updateSession('development.shown', { sessionId, id }),
);
meetingProfileOptions(elements['meeting-profile']);
elements['portal-link'].href = PORTAL_URL;

function request(type, fields = {}) {
  return chrome.runtime.sendMessage({ target: 'worker', type, windowId, ...fields });
}

async function updateSession(type, fields) {
  const response = await request(type, fields);
  if (response?.error) throw new Error(response.error);
}

function formatTime(milliseconds = 0) {
  const seconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function visibleState() {
  return selectedMode === (state.sessionMode ?? 'analysis') ? state : idleState;
}

function renderControls() {
  const locked = activePhases.includes(state.phase);
  elements.home.hidden = Boolean(selectedMode);
  elements.capture.hidden = !selectedMode;
  const meetingStatus = meeting ? 'Reunião do Meet detectada.' : 'Abra uma reunião do Google Meet para iniciar.';
  if (elements['home-meeting'].textContent !== meetingStatus) elements['home-meeting'].textContent = meetingStatus;
  const isAnalysis = selectedMode === 'analysis';
  memory.hideDuringCapture(locked || !isAnalysis);
  sellers.show(isAnalysis && !locked);
  elements['profile-setup'].hidden = !isAnalysis;
  elements.transcript.hidden = !selectedMode || selectedMode === 'recording';
  if (!selectedMode) return;
  const mode = modes[selectedMode];
  const usesBot = (locked ? state.captureMode : elements['capture-mode'].value) === 'attendee';
  if (elements['capture-title'].textContent !== mode.title) elements['capture-title'].textContent = mode.title;
  elements['home-back'].hidden = locked;
  elements['home-back'].disabled = pending;
  elements.setup.hidden = locked;
  elements.start.hidden = locked;
  elements.start.disabled = locked || pending || !meeting || (!usesBot && !micGranted) || !elements.consent.checked;
  elements.start.textContent = usesBot ? 'Enviar bot para a reunião' : mode.start;
  elements.stop.hidden = !locked;
  elements.stop.disabled = state.phase === 'finishing';
  elements.stop.textContent = state.phase === 'starting' ? 'Cancelar captura'
    : usesBot && state.botState !== 'joined_recording' ? 'Retirar bot' : 'Encerrar sessão';
  elements.authorize.hidden = usesBot || micGranted;
  elements['audio-channels'].hidden = usesBot;
  elements['audio-signals'].hidden = state.captureMode === 'attendee';
  elements['video-info'].hidden = locked;
  elements['video-info'].textContent = usesBot ? 'O Attendee grava áudio e vídeo da reunião em um MP4.'
    : 'A gravação inclui o vídeo exibido na aba do Meet.';
  elements['capture-hint'].textContent = usesBot
    ? (selectedMode === 'recording' ? 'Admita o bot na reunião.' : 'Admita o bot. A transcrição usa as legendas do Meet em português do Brasil.')
    : 'O mudo do Meet não desliga o microfone da Vendrix.';
  elements['consent-label'].textContent = `Todos concordaram ${mode.consent} ${usesBot ? 'pelo Attendee e pela Vendrix' : 'pela Vendrix'}.`;
  elements['meet-hint'].textContent = meeting
    ? 'Use a Vendrix depois de entrar na reunião.'
    : 'Abra uma aba de reunião do Google Meet.';
}

function renderLevels([mic, meet] = [0, 0]) {
  elements['mic-level'].value = mic;
  elements['meet-level'].value = meet;
}

function renderState() {
  const view = visibleState();
  const usesBot = view.captureMode === 'attendee';
  const recordingBot = usesBot && view.phase === 'recording';
  elements.phase.dataset.phase = recordingBot && view.botState !== 'joined_recording' ? 'starting' : view.phase;
  const phase = recordingBot ? botLabels[view.botState] ?? 'Bot solicitando entrada'
    : usesBot && view.phase === 'finished' && view.result?.status === 'interrupted' ? 'Sessão processada com pendências'
    : phaseLabels[view.phase];
  if (elements.phase.textContent !== phase) elements.phase.textContent = phase;
  elements.elapsed.textContent = formatTime(view.durationMs);
  renderLevels(view.peaks);
  const notice = formError || view.message || view.warning;
  elements.notice.hidden = !notice;
  if (elements.notice.textContent !== (notice ?? '')) elements.notice.textContent = notice ?? '';
  renderControls();
  const isAnalysis = selectedMode === 'analysis';
  renderCoaching(isAnalysis ? view : idleState);
  renderDevelopment(isAnalysis ? view : idleState);
  elements.participants.hidden = !isAnalysis || !view.participants;
  renderParticipants(isAnalysis ? view : idleState);

  const result = view.result;
  sellers.review(result);
  if (result && elements.commercial.parentElement !== elements.outcome) elements.summary.before(elements.commercial);
  if (!result && elements.commercial.parentElement === elements.outcome) elements.coaching.before(elements.commercial);
  renderCommercial(result ? result.commercial : view.commercial, { sessionId: view.sessionId, guide: view.phase === 'recording' });
  memory.review(result, finalSegments);
  elements.outcome.hidden = !result;
  if (result) {
    const meetingUrl = new URL(PORTAL_URL);
    meetingUrl.searchParams.set('reuniao', result.sessionId);
    elements['open-meeting'].href = meetingUrl.href;
    const status = usesBot ? '' : result.status === 'completed' ? 'Áudio salvo' : 'Áudio parcial salvo';
    const transcript = { disabled: 'transcrição desativada', missing: 'transcrição indisponível' }[result.transcription]
      ?? `${result.segmentCount} ${result.segmentCount === 1 ? 'trecho' : 'trechos'}${result.transcription === 'partial' ? ' (transcrição parcial)' : ''}`;
    const summaryStatus = {
      failed: 'resumo indisponível', disabled: 'resumo desativado', 'no-transcript': 'resumo sem dados', filtered: 'resumo da IA retido para revisão',
    }[result.summaryStatus];
    const videoLabels = usesBot
      ? { complete: 'MP4 salvo', partial: 'MP4 parcial salvo', missing: 'MP4 indisponível' }
      : { complete: 'vídeo salvo', partial: 'vídeo parcial salvo', missing: 'vídeo indisponível' };
    const videoStatus = videoLabels[result.videoStatus];
    const observations = result.development?.observationCount;
    const observationStatus = observations && (result.development.reviewUnavailable ? 'observações arquivadas na sessão'
      : `${observations} ${observations === 1 ? 'observação' : 'observações'} em Meu desenvolvimento`);
    elements.result.textContent = [
      status, videoStatus, selectedMode !== 'recording' && transcript, isAnalysis && summaryStatus,
      MEETING_PROFILES[result.development?.profile.id], observationStatus,
      `Sessão ${result.sessionId}`,
    ].filter(Boolean).join(' · ');
    elements.summary.hidden = !result.summary;
    elements.summary.textContent = result.summary ?? '';
  }
  if (!finalSegments.size && !partialSegments.size) {
    elements['transcript-hint'].textContent = view.transcription === 'disabled'
      ? 'Servidor em modo de gravação. Configure a transcrição no servidor.'
      : 'As falas aparecem aqui durante a reunião.';
  }
}

function scheduleTranscriptRender() {
  const view = elements.segments.ownerDocument.defaultView;
  if (transcriptFrame?.view === view) return;
  if (transcriptFrame) transcriptFrame.view.cancelAnimationFrame(transcriptFrame.id);
  const id = view.requestAnimationFrame(() => {
    transcriptFrame = undefined;
    renderSegments(finalSegments, partialSegments);
    const { result } = visibleState();
    if (result) memory.review(result, finalSegments);
  });
  transcriptFrame = { view, id };
}

function applyState(next) {
  if (activePhases.includes(next.phase)) selectedMode = next.sessionMode ?? 'analysis';
  if (next.phase === 'starting' && state.phase !== 'starting') {
    finalSegments.clear();
    partialSegments.clear();
    elements.consent.checked = false;
    scheduleTranscriptRender();
  }
  if (partialSegments.size && ['finished', 'error'].includes(next.phase)) {
    partialSegments.clear();
    scheduleTranscriptRender();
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

function chooseMode(mode) {
  if (pending || activePhases.includes(state.phase)) return;
  selectedMode = mode;
  formError = null;
  elements.consent.checked = false;
  renderState();
  (mode ? elements['capture-title'] : elements['home-title']).focus();
}

for (const button of elements.home.querySelectorAll('[data-session-mode]')) {
  button.addEventListener('click', () => chooseMode(button.dataset.sessionMode));
}
elements['home-back'].addEventListener('click', () => chooseMode(null));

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
    scheduleTranscriptRender();
    elements.float.textContent = 'Voltar para esta janela';
    windowStatus('O copiloto está na janela flutuante. Mantenha esta janela aberta.');
    floating.addEventListener('pagehide', () => {
      document.body.append(content);
      scheduleTranscriptRender();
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
  if (message.type === 'levels' && state.phase === 'recording') {
    state = { ...state, peaks: message.peaks };
    renderLevels(message.peaks);
  }
  if (message.type === 'segment') {
    addSegment(message.segment);
    scheduleTranscriptRender();
  }
});

elements.consent.addEventListener('change', renderControls);
elements['capture-mode'].addEventListener('change', () => {
  elements.consent.checked = false;
  renderControls();
});
elements.start.addEventListener('click', async () => {
  if (!selectedMode) return;
  const isAnalysis = selectedMode === 'analysis';
  if (isAnalysis && (memory.busy || sellers.busy)) {
    formError = 'Aguarde a memória e o perfil terminarem de carregar ou salvar.';
    renderState();
    return;
  }
  pending = true;
  formError = null;
  renderState();
  try {
    const response = await request('start', {
      consentConfirmed: elements.consent.checked, meeting, opportunityId: isAnalysis ? memory.opportunityId : undefined,
      sellerId: isAnalysis ? sellers.sellerId : undefined, meetingProfile: isAnalysis ? elements['meeting-profile'].value : undefined,
      captureMode: elements['capture-mode'].value, sessionMode: selectedMode,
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
    scheduleTranscriptRender();
  }
} catch {
  formError = 'Não foi possível consultar a captura. Reabra o painel.';
  renderState();
}
