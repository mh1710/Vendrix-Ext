const offscreenUrl = chrome.runtime.getURL('offscreen.html');
const panelUrl = chrome.runtime.getURL('panel.html');
let starting;

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch(console.error);
});

function meetingPath(value) {
  if (!value) return null;
  const url = new URL(value);
  return url.origin === 'https://meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(url.pathname)
    ? url.pathname.replace(/\/$/, '')
    : null;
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

async function start(windowId, consentConfirmed, confirmedMeeting, opportunityId) {
  if (consentConfirmed !== true) throw new Error('Confirme que todos concordaram com a gravação.');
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
        justification: 'Gravar o microfone e o áudio e vídeo da aba do Google Meet após a confirmação do usuário.',
      });
    }

    const currentTab = await activeMeeting(windowId);
    if (request.cancelled || currentTab?.tabId !== meeting.tabId || currentTab.path !== meeting.path) {
      throw new Error('A aba de reunião mudou. Volte à reunião e tente novamente.');
    }

    let streamId;
    try {
      streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: meeting.tabId });
    } catch {
      throw new Error('Clique no ícone da Vendrix na barra do Chrome com a reunião aberta e tente novamente.');
    }
    if (request.cancelled) throw new Error('A aba de reunião mudou.');
    return await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', ...meeting, streamId, opportunityId });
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
    const active = ['starting', 'recording'].includes(message.state.phase);
    chrome.action.setBadgeText({ text: active ? 'REC' : '' }).catch(() => {});
    if (active) chrome.action.setBadgeBackgroundColor({ color: '#9C303D' }).catch(() => {});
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
      case 'start': return start(message.windowId, message.consentConfirmed, message.meeting, message.opportunityId);
      case 'stop': return requestOffscreen('stop');
      default: throw new Error('Comando desconhecido.');
    }
  }

  handle().then(respond, (error) => respond({ error: error.message }));
  return true;
});
