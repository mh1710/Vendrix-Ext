import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createJsonStore } from './json-store.js';
import { MemoryError } from './memory.js';
import { RagError } from './rag-client.js';

const localHost = /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const finished = new Set(['completed', 'interrupted']);
const maxDocument = 32 * 1024 * 1024;
const portalFiles = new Map([
  ['/portal/', ['index.html', 'text/html']],
  ['/portal/portal.css', ['portal.css', 'text/css']],
  ['/portal/portal.js', ['portal.js', 'application/javascript']],
]);
const assetTypes = new Map([
  ['recording.mp4', 'video/mp4'], ['video.webm', 'video/webm'], ['audio.wav', 'audio/wav'],
  ['transcript.json', 'application/json'], ['insights.json', 'application/json'], ['summary.md', 'text/plain; charset=utf-8'],
]);

class PortalError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readText(filename) {
  try {
    const info = await lstat(filename);
    return info.isFile() ? await readFile(filename, 'utf8') : undefined;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function readJson(filename) {
  const text = await readText(filename);
  return text ? JSON.parse(text) : null;
}

async function body(request, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > max) {
      request.resume();
      throw new PortalError(413, 'O conteúdo excede o limite de tamanho.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function jsonBody(request, max) {
  const text = await body(request, max);
  try { return JSON.parse(text.toString()); } catch { throw new PortalError(400, 'Envie um objeto JSON válido.'); }
}

function fileRange(value, size) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!range || (!range[1] && !range[2]) || size < 1) return null;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end ? { start, end } : null;
}

async function serveAsset(request, response, directory, name) {
  const type = assetTypes.get(name);
  if (!type) throw new PortalError(404, 'Arquivo da sessão não encontrado.');
  const filename = join(directory, name);
  const info = await lstat(filename);
  if (!info.isFile()) throw new PortalError(404, 'Arquivo da sessão não encontrado.');
  const range = request.headers.range && fileRange(request.headers.range, info.size);
  if (request.headers.range && !range) {
    response.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
    return;
  }
  response.writeHead(range ? 206 : 200, {
    'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': range ? range.end - range.start + 1 : info.size,
    ...(range && { 'Content-Range': `bytes ${range.start}-${range.end}/${info.size}` }),
  });
  if (request.method === 'HEAD') response.end();
  else await pipeline(createReadStream(filename, range || undefined), response);
}

function meetingInfo(metadata, edit) {
  const { sessionId, startedAt, stoppedAt, durationMs, captureMode, sessionMode, status, transcription, summaryStatus, opportunity, segmentCount } = metadata;
  return { sessionId, startedAt, stoppedAt, durationMs, captureMode, sessionMode, status, transcription, summaryStatus, opportunity, segmentCount, title: edit?.title };
}

export function createPortal({ recordingsDir, memory, rag }) {
  const catalog = createJsonStore(recordingsDir, 'portal.json', () => ({}));

  async function sessionDirectory(id) {
    if (!uuid.test(id)) throw new PortalError(404, 'Reunião não encontrada.');
    const directory = join(recordingsDir, id);
    if (!(await lstat(directory)).isDirectory()) throw new PortalError(404, 'Reunião não encontrada.');
    return directory;
  }

  async function listMeetings() {
    const entries = await readdir(recordingsDir, { withFileTypes: true }).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const edits = await catalog.read();
    const directories = entries.filter((entry) => entry.isDirectory() && uuid.test(entry.name));
    const meetings = [];
    for (let offset = 0; offset < directories.length; offset += 24) {
      const batch = await Promise.all(directories.slice(offset, offset + 24).map(async ({ name }) => {
        const metadata = await readJson(join(recordingsDir, name, 'metadata.json')).catch(() => null);
        return metadata?.sessionId === name && metadata.startedAt ? meetingInfo(metadata, edits[name]) : null;
      }));
      meetings.push(...batch.filter(Boolean));
    }
    return meetings.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async function getMeeting(directory, metadata) {
    const edit = (await catalog.read())[metadata.sessionId];
    const { participants, commercial, development } = metadata;
    const available = finished.has(metadata.status);
    const [transcript, summary, insights] = available ? await Promise.all([
      readJson(join(directory, 'transcript.json')).catch(() => null), readText(join(directory, 'summary.md')),
      readJson(join(directory, 'insights.json')).catch(() => null),
    ]) : [];
    const assets = Object.entries(metadata.artifacts ?? {}).filter(([, name]) => assetTypes.has(name));
    return {
      ...meetingInfo(metadata, edit), participants, commercial, development,
      segments: transcript?.segments ?? [], summary: edit?.summary ?? summary ?? '', originalSummary: edit?.summary == null ? undefined : summary,
      insights: insights?.analyses ?? [], materials: insights?.materials ?? [], assets: available ? Object.fromEntries(assets) : {},
    };
  }

  async function verifyScope(value) {
    if (!value) return undefined;
    if (typeof value !== 'string' || !uuid.test(value) || !memory) throw new PortalError(400, 'Selecione uma oportunidade cadastrada.');
    await memory.get(value);
    return value;
  }

  async function library(request, response, url) {
    if (!rag) throw new PortalError(503, 'Configure a biblioteca central da Vendrix no servidor.');
    const path = url.pathname;
    if (path === '/api/library/documents' && request.method === 'GET') return json(response, 200, await rag.list());
    if (path === '/api/library/documents' && request.method === 'POST') {
      const filename = url.searchParams.get('filename') ?? '';
      if (filename.length > 180 || /[/\\\u0000-\u001f]/.test(filename) || !/\.(pdf|pptx|docx|xlsx)$/i.test(filename)) {
        throw new PortalError(400, 'Selecione um PDF, PPTX, DOCX ou XLSX.');
      }
      const opportunityId = await verifyScope(url.searchParams.get('opportunityId'));
      const documentId = url.searchParams.get('documentId');
      if (documentId && !uuid.test(documentId)) throw new PortalError(400, 'Material inválido.');
      return json(response, 202, await rag.upload({ filename, opportunityId, documentId, body: await body(request, maxDocument) }));
    }
    if (path === '/api/library/search' && request.method === 'POST') {
      const data = await jsonBody(request, 8_000);
      const query = typeof data?.query === 'string' && data.query.trim();
      if (!query || query.length > 1_000) throw new PortalError(400, 'Informe uma busca com até mil caracteres.');
      const opportunityId = await verifyScope(data.opportunityId);
      return json(response, 200, { sources: await rag.search({ query, opportunityId }) });
    }
    const [, scope, id, action] = /^\/api\/library\/(sources|versions)\/([0-9a-f-]+)(?:\/(file|retry))?$/.exec(path) ?? [];
    if (id && uuid.test(id)) {
      if (scope === 'sources' && !action && request.method === 'GET') return json(response, 200, await rag.source(id));
      if (scope === 'versions' && action === 'retry' && request.method === 'POST') return json(response, 202, await rag.retry(id));
      if (scope === 'versions' && action === 'file' && request.method === 'GET') {
        const file = await rag.file(id);
        const headers = Object.fromEntries(['content-type', 'content-disposition', 'content-length']
          .map((name) => [name, file.headers.get(name)]).filter(([, value]) => value));
        response.writeHead(200, headers);
        return pipeline(Readable.fromWeb(file.body), response);
      }
    }
    throw new PortalError(404, 'Recurso da biblioteca não encontrado.');
  }

  return async function servePortal(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (!localHost.test(request.headers.host ?? '')) throw new PortalError(403, 'Use o endereço local da Vendrix.');
      const origin = `http://${request.headers.host}`;
      if (request.headers.origin && request.headers.origin !== origin) throw new PortalError(403, 'Origem do portal não autorizada.');
      const url = new URL(request.url, origin);
      const path = url.pathname;
      if (path === '/portal' && request.method === 'GET') return response.writeHead(302, { Location: '/portal/' }).end();
      const page = request.method === 'GET' && portalFiles.get(path);
      if (page) {
        const [filename, type] = page;
        const content = await readFile(new URL(`../portal/${filename}`, import.meta.url));
        return response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(content);
      }
      if (path === '/api/portal' && request.method === 'GET') {
        const opportunities = memory ? (await memory.list()).opportunities : [];
        return json(response, 200, { opportunities, library: Boolean(rag), maxDocument });
      }
      if (path.startsWith('/api/library/')) return await library(request, response, url);
      if (path === '/api/meetings' && request.method === 'GET') return json(response, 200, { meetings: await listMeetings() });
      const [, meetingId, asset] = /^\/api\/meetings\/([0-9a-f-]+)(?:\/assets\/([a-z0-9.]+))?$/.exec(path) ?? [];
      if (meetingId) {
        const directory = await sessionDirectory(meetingId);
        const metadata = await readJson(join(directory, 'metadata.json'));
        if (metadata?.sessionId !== meetingId) throw new PortalError(404, 'Reunião não encontrada.');
        if (asset && ['GET', 'HEAD'].includes(request.method) && finished.has(metadata.status)) return await serveAsset(request, response, directory, asset);
        if (!asset && request.method === 'GET') return json(response, 200, await getMeeting(directory, metadata));
        if (!asset && request.method === 'PATCH') {
          if (!finished.has(metadata.status)) throw new PortalError(409, 'Aguarde o encerramento da reunião.');
          const input = await jsonBody(request, 90_000);
          const fields = ['title', 'summary'].filter((key) => Object.hasOwn(input ?? {}, key));
          if (!fields.length) throw new PortalError(400, 'Informe o título ou o resumo.');
          const edit = {};
          for (const key of fields) {
            const max = key === 'title' ? 120 : 20_000;
            if (typeof input[key] !== 'string' || input[key].length > max) throw new PortalError(400, 'Confira o tamanho do texto.');
            edit[key] = input[key].trim();
          }
          await catalog.update((store) => { store[meetingId] = { ...store[meetingId], ...edit }; });
          return json(response, 200, await getMeeting(directory, metadata));
        }
      }
      throw new PortalError(404, 'Página não encontrada.');
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof PortalError || error instanceof RagError) return json(response, error.status, { message: error.message });
      if (error instanceof MemoryError) return json(response, 400, { message: error.message });
      if (error.code === 'ENOENT') return json(response, 404, { message: 'Reunião ou arquivo não encontrado.' });
      console.error(`Falha no portal da Vendrix (${error.code ?? error.name}).`);
      return json(response, 500, { message: 'O portal não conseguiu acessar os dados locais.' });
    }
  };
}
