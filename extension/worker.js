import { MEET_ROOM_PATH, SESSION_MODES } from './protocol.js';

const offscreenUrl = chrome.runtime.getURL('offscreen.html');
const panelUrl = chrome.runtime.getURL('panel.html');
let starting;
let badgeActive;

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
});

function meetingPath(value) {
  if (!value) return null;
  const url = new URL(value);
  const path = url.pathname.replace(/\/$/, '');
  return url.origin === 'https://meet.google.com' && MEET_ROOM_PATH.test(path) ? path : null;
}

async function activeMeeting(windowId) {
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  const path = meetingPath(tab?.url);
  return path ? { tabId: tab.id, path } : null;
}

async function openDetachedPanel(windowId) {
  const url = `${panelUrl}?window=${windowId}`;
  const [existing] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });
  if (existing && existing.windowId >= 0) {
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.windows.create({ url, type: 'popup', width: 420, height: 680 });
  }
}

async function hasOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [offscreenUrl],
  });
  return contexts.length > 0;
}

async function requestOffscreen(type, fields = {}) {
  if (!await hasOffscreen()) return { state: { phase: 'idle' }, segments: [] };
  return chrome.runtime.sendMessage({ target: 'offscreen', type, ...fields });
}

async function start({ windowId, consentConfirmed, meeting: confirmedMeeting, opportunityId, sellerId, meetingProfile, captureMode = 'browser', sessionMode }) {
  if (consentConfirmed !== true) throw new Error('Confirme que todos concordaram com a gravação.');
  if (!['browser', 'attendee'].includes(captureMode)) throw new Error('Escolha uma origem de captura.');
  if (sessionMode !== undefined && !SESSION_MODES.includes(sessionMode)) throw new Error('Selecione um modo da Vendrix.');
  if (starting) throw new Error('A Vendrix já está iniciando uma sessão.');
  const request = { meeting: null, cancelled: false };
  starting = request;
  try {
    const meeting = await activeMeeting(windowId);
    if (!meeting) throw new Error('Abra uma reunião do Google Meet nesta janela.');
    if (meeting.tabId !== confirmedMeeting?.tabId || meeting.path !== confirmedMeeting.path) {
      throw new Error('A reunião mudou. Confirme a gravação na aba atual.');
    }
    request.meeting = meeting;
    if (await hasOffscreen()) {
      const { state } = await requestOffscreen('snapshot');
      if (['starting', 'recording', 'finishing'].includes(state.phase)) {
        throw new Error('Já existe uma reunião em andamento na Vendrix.');
      }
    } else {
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['USER_MEDIA'],
        justification: 'Manter a sessão de gravação autorizada do Google Meet enquanto o painel estiver fechado.',
      });
    }

    const currentTab = await activeMeeting(windowId);
    if (request.cancelled || currentTab?.tabId !== meeting.tabId || currentTab.path !== meeting.path) {
      throw new Error('A aba de reunião mudou. Volte à reunião e tente novamente.');
    }

    let streamId;
    if (captureMode === 'browser') {
      try {
        streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: meeting.tabId });
      } catch {
        throw new Error('Clique no ícone da Vendrix na barra do Chrome com a reunião aberta e tente novamente.');
      }
    }
    if (request.cancelled) throw new Error('A aba de reunião mudou.');
    return await chrome.runtime.sendMessage({
      target: 'offscreen', type: 'start', ...meeting, streamId, opportunityId, sellerId, meetingProfile, captureMode, sessionMode,
    });
  } finally {
    starting = null;
  }
}

function stopForTab(tabId, path = null) {
  if (starting?.meeting?.tabId === tabId && starting.meeting.path !== path) starting.cancelled = true;
  requestOffscreen('tab.changed', { tabId, path }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => stopForTab(tabId));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') stopForTab(tabId);
  else if (change.url) stopForTab(tabId, meetingPath(change.url));
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url === offscreenUrl && message.target === 'views' && message.type === 'state') {
    const { phase, captureMode, botState } = message.state;
    const active = captureMode === 'attendee' ? phase === 'recording' && botState === 'joined_recording'
      : ['starting', 'recording'].includes(phase);
    if (active === badgeActive) return;
    badgeActive = active;
    const text = chrome.action.setBadgeText({ text: active ? 'REC' : '' });
    const color = active ? chrome.action.setBadgeBackgroundColor({ color: '#9C303D' }) : undefined;
    Promise.all([text, color]).catch(() => { badgeActive = undefined; });
    return;
  }
  if (sender.url?.split('?')[0] !== panelUrl || message.target !== 'worker') return;

  async function handle() {
    switch (message.type) {
      case 'meeting': return { meeting: await activeMeeting(message.windowId) };
      case 'detach':
        if (!Number.isInteger(message.windowId) || message.windowId < 0) throw new Error('Janela de reunião inválida.');
        await openDetachedPanel(message.windowId);
        return {};
      case 'snapshot': return requestOffscreen('snapshot');
      case 'start': return start(message);
      case 'participant.role':
        return requestOffscreen('participant.role', { sessionId: message.sessionId, speakerId: message.speakerId, role: message.role });
      case 'participant.seller':
        return requestOffscreen('participant.seller', { sessionId: message.sessionId, speakerId: message.speakerId, sellerId: message.sellerId });
      case 'meeting.profile':
        return requestOffscreen('meeting.profile', { sessionId: message.sessionId, profile: message.profile });
      case 'development.shown':
        return requestOffscreen('development.shown', { sessionId: message.sessionId, id: message.id });
      case 'stop': return requestOffscreen('stop');
      default: throw new Error('Comando desconhecido.');
    }
  }

  handle().then(respond, (error) => respond({ error: error.message }));
  return true;
});
