const element = (id) => document.getElementById(id);
const query = new URL(location.href).searchParams;
const meetingId = query.get('reuniao');
const sourceId = query.get('fonte');
const page = sourceId ? 'source' : meetingId ? 'meeting' : query.has('biblioteca') ? 'library' : 'meetings';
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const video = element('video');
const audio = element('audio');
const modeNames = { recording: 'Gravação', transcription: 'Transcrição', analysis: 'Análise' };
const phases = { completed: 'Concluída', interrupted: 'Interrompida', starting: 'Iniciando', recording: 'Em andamento' };
const indexStates = { queued: 'Na fila', processing: 'Indexando', ready: 'Disponível', failed: 'Falhou' };
const approvalLabels = { pending: 'Avaliação pendente', conditional: 'Aprovação condicionada', accepted: 'Aceite declarado pelo cliente' };
const steps = { proposed: 'Próximo passo proposto', conditional: 'Próximo passo condicionado', committed: 'Compromisso declarado' };
let meetings = [];
let meeting;
let config;
let uploadDocument;
let indexingTimer;
let pairedAudio = false;

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function link(text, href, className) {
  const item = node('a', text, className);
  item.href = href;
  return item;
}

function button(text, action) {
  const item = node('button', text, 'secondary');
  item.type = 'button';
  item.addEventListener('click', action);
  return item;
}

function status(text, value) {
  const item = node('span', text, 'status');
  item.dataset.status = value;
  return item;
}

function message(id, text = '') {
  element(id).textContent = text;
  element(id).hidden = !text;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message ?? 'O servidor local não respondeu à solicitação.');
  return data;
}

function json(method, value) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}

function normalized(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function day(value) {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? date.format(milliseconds) : 'Data indisponível';
}

function clock(ms) {
  if (!Number.isFinite(ms)) return '—';
  const total = Math.floor(Math.max(ms, 0) / 1000);
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function archived(data) {
  return ['completed', 'interrupted'].includes(data.status);
}

function meetingTitle(data) {
  return data.title || data.opportunity?.name || 'Reunião do Google Meet';
}

function meetingPath(id) {
  return `/api/meetings/${encodeURIComponent(id)}`;
}

function mediaPath(file) {
  return `${meetingPath(meeting.sessionId)}/assets/${encodeURIComponent(file)}`;
}

function sourcePath(id) {
  return `/portal/?fonte=${encodeURIComponent(id)}`;
}

function documentFile(id, renderedPage) {
  return `/api/library/versions/${encodeURIComponent(id)}/file${renderedPage ? `#page=${renderedPage}` : ''}`;
}

function renderMeetings() {
  const phrase = normalized(element('meeting-query').value.trim());
  const selected = element('meeting-status').value;
  const filtered = meetings.filter((data) => {
    const phase = selected === 'active' ? !archived(data) : !selected || data.status === selected;
    return phase && normalized(`${meetingTitle(data)} ${data.opportunity?.name ?? ''} ${data.sessionId}`).includes(phrase);
  });
  element('meeting-count').textContent = `${filtered.length} ${filtered.length === 1 ? 'reunião' : 'reuniões'}`;
  element('meeting-table').hidden = !filtered.length;
  message('meeting-empty', filtered.length ? '' : meetings.length
    ? 'Nenhuma reunião corresponde à busca.' : 'As reuniões gravadas pela extensão aparecem aqui.');
  element('meeting-rows').replaceChildren(...filtered.map((data) => {
    const name = node('td');
    name.append(link(meetingTitle(data), `/portal/?reuniao=${encodeURIComponent(data.sessionId)}`, 'meeting-name'));
    if (data.title && data.opportunity?.name) name.append(node('p', data.opportunity.name, 'muted'));
    const time = node('time', day(data.startedAt));
    time.dateTime = data.startedAt;
    const when = node('td');
    when.append(time);
    const phase = node('td');
    phase.append(status(phases[data.status] ?? 'Em processamento', data.status));
    const row = node('tr');
    row.append(name, when, node('td', modeNames[data.sessionMode] ?? 'Análise'), phase, node('td', clock(data.durationMs)));
    return row;
  }));
}

function seek(player, seconds) {
  if (!Number.isFinite(seconds)) return;
  player.currentTime = Number.isFinite(player.duration) ? Math.min(seconds, player.duration) : seconds;
}

video.addEventListener('play', () => {
  if (!pairedAudio) return;
  seek(audio, video.currentTime);
  void audio.play().catch(() => { audio.hidden = false; });
});
for (const event of ['ended', 'pause', 'waiting']) video.addEventListener(event, () => { if (pairedAudio) audio.pause(); });
video.addEventListener('playing', () => {
  if (!pairedAudio || !audio.paused) return;
  seek(audio, video.currentTime);
  void audio.play().catch(() => { audio.hidden = false; });
});
video.addEventListener('seeking', () => { if (pairedAudio) seek(audio, video.currentTime); });
video.addEventListener('ratechange', () => { if (pairedAudio) audio.playbackRate = video.playbackRate; });
video.addEventListener('timeupdate', () => {
  if (pairedAudio && !audio.paused && Math.abs(audio.currentTime - video.currentTime) > .4) seek(audio, video.currentTime);
});

function renderRecording() {
  const { assets } = meeting;
  pairedAudio = Boolean(assets.video === 'video.webm' && assets.audio);
  for (const [player, name] of [[video, assets.video], [audio, assets.audio]]) {
    const path = name && mediaPath(name);
    if (path && player.getAttribute('src') !== path) player.src = path;
    else if (!path && player.hasAttribute('src')) { player.removeAttribute('src'); player.load(); }
  }
  video.hidden = !assets.video;
  audio.hidden = !assets.audio || pairedAudio;
  message('recording-empty', assets.video || assets.audio ? '' : archived(meeting)
    ? 'A sessão não tem um arquivo de mídia disponível.' : 'A gravação estará disponível quando a sessão for finalizada.');
  const names = { video: 'Baixar vídeo', audio: 'Baixar áudio', transcript: 'Baixar transcrição', summary: 'Baixar resumo original' };
  const files = Object.entries(assets).filter(([kind]) => names[kind]).map(([kind, filename]) => {
    const download = link(names[kind], mediaPath(filename));
    download.download = filename;
    return download;
  });
  element('downloads').replaceChildren(...files);
}

function renderTranscript() {
  if (!meeting) return;
  const search = normalized(element('transcript-query').value.trim());
  const participants = new Map((meeting.participants ?? []).map(({ id, label }) => [id, label]));
  const segments = meeting.segments.filter(({ text, speakerName }) => normalized(`${speakerName ?? ''} ${text}`).includes(search));
  const player = meeting.assets.video ? video : meeting.assets.audio ? audio : null;
  message('transcript-empty', segments.length ? '' : meeting.segments.length ? 'Nenhuma fala corresponde à busca.' : 'Transcrição indisponível nesta sessão.');
  element('transcript-lines').replaceChildren(...segments.map((segment) => {
    const { text, speakerId, speakerName, startMs } = segment;
    const time = clock(startMs);
    const marker = player && Number.isFinite(startMs) ? button(time, () => {
      seek(player, startMs / 1000);
      void player.play().catch(() => {});
    }) : node('time', time);
    if (marker.tagName === 'BUTTON') marker.setAttribute('aria-label', `Reproduzir a partir de ${time}`);
    const content = node('div', null, 'spoken');
    content.append(node('b', speakerName || participants.get(speakerId) || (speakerId === 'local' ? 'Você' : 'Participante')), node('p', text));
    const item = node('li');
    item.append(marker, content);
    return item;
  }));
}

function showFacts() {
  const facts = element('commercial-facts');
  const { approval, nextStep } = meeting.commercial ?? {};
  const records = [
    approval && { label: approvalLabels[approval.status], detail: approval.condition, evidence: approval.evidence },
    nextStep && { label: steps[nextStep.status], detail: [nextStep.action, nextStep.owner?.label, nextStep.due?.expression].filter(Boolean).join(' · '), evidence: nextStep.evidence },
  ].filter(Boolean);
  facts.hidden = !records.length;
  facts.replaceChildren(...records.map(({ label, detail, evidence }) => {
    const entry = node('details');
    entry.append(node('summary', label), node('p', detail), node('p', `${evidence.label} · ${clock(evidence.startMs)} · ${evidence.text}`, 'muted'));
    return entry;
  }));
}

function renderMeeting() {
  element('page-title').textContent = meetingTitle(meeting);
  message('page-meta', [day(meeting.startedAt), modeNames[meeting.sessionMode], phases[meeting.status], clock(meeting.durationMs)].filter(Boolean).join(' · '));
  element('edit-meeting').hidden = !archived(meeting);
  element('summary-text').textContent = meeting.summary || (archived(meeting) ? 'Ainda não há um resumo para esta reunião.' : 'O resumo aparece após o processamento da reunião.');
  renderRecording();
  showFacts();
  renderTranscript();
  const citations = new Map((meeting.materials ?? []).flatMap(({ sources }) => sources).map((source) => [source.id, source]));
  element('materials-used').hidden = !citations.size;
  element('material-links').replaceChildren(...[...citations.values()].map((source) => {
    const row = node('li');
    row.append(link(source.label, sourcePath(source.id)));
    return row;
  }));
}

function options(select, first) {
  select.replaceChildren(new Option(first, ''), ...config.opportunities.map(({ id, name }) => new Option(name, id)));
}

function openUpload(data) {
  uploadDocument = data;
  element('upload-form').reset();
  message('upload-notice');
  element('upload-title').textContent = data ? `Nova versão de ${data.name}` : 'Adicionar material';
  element('upload-scope').disabled = Boolean(data);
  element('upload-scope').value = data?.opportunity_id ?? '';
  element('upload-dialog').showModal();
}

async function loadLibrary() {
  clearTimeout(indexingTimer);
  const { documents } = await request('/api/library/documents');
  message('library-empty', documents.length ? '' : 'Envie o primeiro material para habilitar a busca nas fontes.');
  const opportunities = new Map(config.opportunities.map(({ id, name }) => [id, name]));
  element('documents').replaceChildren(...documents.map((data) => {
    const item = node('li');
    const scope = data.opportunity_id ? opportunities.get(data.opportunity_id) ?? 'Oportunidade vinculada' : 'Biblioteca comum';
    item.append(node('h3', data.name), node('p', `${scope} · versão ${data.version}`, 'muted'), status(indexStates[data.status], data.status));
    if (data.active_version && data.active_version !== data.version) item.append(node('p', `Versão ${data.active_version} disponível para consulta.`, 'muted'));
    if (data.failure) item.append(node('p', data.failure, 'muted'));
    const actions = node('div', null, 'actions');
    const original = link(`Abrir v${data.version}`, documentFile(data.version_id));
    original.target = '_blank';
    original.rel = 'noopener';
    actions.append(original, button('Nova versão', () => openUpload(data)));
    if (data.active_version_id && data.active_version_id !== data.version_id) {
      const active = link(`Abrir vigente v${data.active_version}`, documentFile(data.active_version_id));
      active.target = '_blank';
      active.rel = 'noopener';
      actions.append(active);
    }
    if (data.status === 'failed') actions.append(button('Reindexar', async (event) => {
      event.currentTarget.disabled = true;
      try {
        await request(`/api/library/versions/${encodeURIComponent(data.version_id)}/retry`, { method: 'POST' });
        await loadLibrary();
      } catch (error) { message('notice', error.message); }
    }));
    item.append(actions);
    return item;
  }));
  if (documents.some(({ status: state }) => ['queued', 'processing'].includes(state))) {
    indexingTimer = setTimeout(() => { void loadLibrary().catch((error) => message('notice', error.message)); }, 2500);
  }
}

async function loadPage() {
  const refresh = element('refresh');
  refresh.disabled = true;
  message('notice');
  try {
    if (page === 'meetings') {
      ({ meetings } = await request('/api/meetings'));
      renderMeetings();
    } else if (page === 'meeting') {
      meeting = await request(meetingPath(meetingId));
      renderMeeting();
    } else if (page === 'source') {
      const citation = await request(`/api/library/sources/${encodeURIComponent(sourceId)}`);
      element('page-title').textContent = citation.name;
      message('page-meta', `Versão ${citation.version} · ${citation.active ? 'Vigente' : 'Versão anterior'}`);
      element('source-location').textContent = citation.locator;
      element('source-text').textContent = citation.text;
      element('source-file').href = documentFile(citation.version_id, citation.format === 'pdf' && citation.pages[0]);
    } else {
      config = await request('/api/portal');
      options(element('search-scope'), 'Biblioteca comum');
      options(element('upload-scope'), 'Biblioteca comum');
      element('add-document').hidden = !config.library;
      element('search-form').querySelector('button').disabled = !config.library;
      if (config.library) await loadLibrary();
      else message('library-empty', 'Configure a biblioteca central no servidor para importar e buscar materiais.');
    }
  } catch (error) { message('notice', error.message); }
  finally { refresh.disabled = false; }
}

element(page).hidden = false;
const inLibrary = ['library', 'source'].includes(page);
element(inLibrary ? 'nav-library' : 'nav-meetings').setAttribute('aria-current', 'page');
if (inLibrary) element('page-title').textContent = 'Biblioteca comercial';
if (page === 'source' || page === 'meeting') {
  const back = element('back');
  back.hidden = false;
  back.href = inLibrary ? '/portal/?biblioteca=1' : '/portal/';
  back.textContent = inLibrary ? 'Voltar à biblioteca' : 'Voltar às reuniões';
}
element('refresh').addEventListener('click', loadPage);
element('meeting-query').addEventListener('input', renderMeetings);
element('meeting-status').addEventListener('change', renderMeetings);
element('transcript-query').addEventListener('input', renderTranscript);
element('add-document').addEventListener('click', () => openUpload());
element('cancel-upload').addEventListener('click', () => element('upload-dialog').close());
element('cancel-edit').addEventListener('click', () => element('edit-dialog').close());
element('edit-meeting').addEventListener('click', () => {
  element('meeting-title-input').value = meeting.title ?? '';
  element('summary-input').value = meeting.summary;
  message('edit-notice');
  element('edit-dialog').showModal();
});

element('edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter ?? event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  message('edit-notice');
  try {
    meeting = await request(meetingPath(meetingId), json('PATCH', { title: element('meeting-title-input').value, summary: element('summary-input').value }));
    element('edit-dialog').close();
    renderMeeting();
    message('notice', 'Registro atualizado.');
  } catch (error) { message('edit-notice', error.message); }
  finally { submit.disabled = false; }
});

element('upload-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = element('document-file').files[0];
  if (!file || file.size > config.maxDocument) return message('upload-notice', 'Selecione um arquivo de até 32 MiB.');
  const submit = event.submitter ?? event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  message('upload-notice', 'Enviando arquivo…');
  const params = new URLSearchParams({ filename: file.name });
  const scope = element('upload-scope').value || uploadDocument?.opportunity_id;
  if (scope) params.set('opportunityId', scope);
  if (uploadDocument) params.set('documentId', uploadDocument.id);
  try {
    await request(`/api/library/documents?${params}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    element('upload-dialog').close();
    message('notice', 'Material recebido. A biblioteca mostra o andamento da indexação.');
    await loadLibrary().catch((error) => message('notice', error.message));
  } catch (error) { message('upload-notice', error.message); }
  finally { submit.disabled = false; }
});

element('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = event.submitter ?? event.currentTarget.querySelector('button[type="submit"]');
  submit.disabled = true;
  message('search-state', 'Buscando nos materiais…');
  element('search-results').replaceChildren();
  try {
    const { sources } = await request('/api/library/search', json('POST', {
      query: element('library-query').value, opportunityId: element('search-scope').value || undefined,
    }));
    message('search-state', sources.length ? '' : 'Nenhum trecho encontrado no escopo selecionado.');
    element('search-results').replaceChildren(...sources.map((source) => {
      const item = node('li');
      item.append(link(`${source.name} · v${source.version} · ${source.locator}`, sourcePath(source.id)), node('p', source.text));
      return item;
    }));
  } catch (error) { message('search-state', error.message); }
  finally { submit.disabled = false; }
});

void loadPage();
