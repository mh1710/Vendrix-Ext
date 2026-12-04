import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const API_TIMEOUT_MS = 8_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const MAX_RECORDING_BYTES = 2 * 1024 ** 3;

export class AttendeeError extends Error {
  constructor(message, { status, retryable = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function apiError(status) {
  if ([401, 403].includes(status)) {
    return new AttendeeError('Confira a chave e as permissões do projeto no Attendee.', { status });
  }
  if (status === 429) {
    return new AttendeeError('O Attendee atingiu o limite de requisições.', { status, retryable: true });
  }
  return new AttendeeError(`O Attendee retornou HTTP ${status}.`, { status, retryable: status >= 500 });
}

function botDetails(details) {
  if (typeof details?.id !== 'string' || !/^bot_[a-zA-Z0-9_-]+$/.test(details.id) ||
    typeof details.state !== 'string') {
    throw new AttendeeError('O Attendee retornou um identificador ou estado de bot inválido.', { retryable: true });
  }
  return details;
}

export function createAttendeeClient({
  key,
  baseUrl = 'https://app.attendee.dev',
  botName = 'Vendrix (gravação)',
  pollMs = 3_000,
  finalizeMs = 90_000,
}) {
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('ATTENDEE_BASE_URL inválida. Informe a URL da instância do Attendee.');
  }
  const endpoint = `${base.href.replace(/\/$/, '')}/api/v1/bots`;

  async function api(path = '', { method = 'GET', body, signal } = {}) {
    const timeout = AbortSignal.timeout(API_TIMEOUT_MS);
    const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
    try {
      const response = await fetch(endpoint + path, {
        method, signal: requestSignal, redirect: 'error',
        headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw apiError(response.status);
      }
      return await response.json();
    } catch (error) {
      if (signal?.aborted || error instanceof AttendeeError) throw error;
      throw new AttendeeError('A conexão com a API do Attendee falhou.', { retryable: true });
    }
  }

  return {
    pollMs, finalizeMs,
    async create(path, sessionId, { transcriptionEnabled = true } = {}) {
      const body = {
        meeting_url: `https://meet.google.com${path}`,
        bot_name: botName,
        deduplication_key: sessionId,
        transcription_settings: transcriptionEnabled
          ? { meeting_closed_captions: { google_meet_language: 'pt-BR' } }
          : { enabled: false },
        recording_settings: { format: 'mp4', view: 'gallery_view', resolution: '720p' },
        automatic_leave_settings: { waiting_room_timeout_seconds: 120, max_uptime_seconds: 7_200 },
      };
      try {
        return botDetails(await api('', { method: 'POST', body }));
      } catch (error) {
        if (error.retryable && error.status !== 429) {
          // A resposta pode ter se perdido após a criação do bot.
          const list = await api(`?deduplication_key=${sessionId}`).catch(() => null);
          const recovered = Array.isArray(list?.results) && list.results.find((candidate) =>
            candidate?.deduplication_key === sessionId && candidate.meeting_url === body.meeting_url);
          if (recovered) return botDetails(recovered);
        }
        throw error;
      }
    },
    async status(id, signal) {
      return botDetails(await api(`/${id}`, { signal }));
    },
    async leave(id) {
      return botDetails(await api(`/${id}/leave`, { method: 'POST' }));
    },
    async transcript(id, { since, signal } = {}) {
      const query = since ? `?updated_after=${encodeURIComponent(since)}` : '';
      const rows = await api(`/${id}/transcript${query}`, { signal });
      if (!Array.isArray(rows)) throw new AttendeeError('O Attendee retornou uma transcrição inválida.', { retryable: true });
      return rows;
    },
    recording(id) {
      return api(`/${id}/recording`);
    },
    async downloadRecording(value, directory) {
      let url;
      try {
        url = new URL(value, base);
      } catch {
        throw new AttendeeError('O Attendee retornou uma URL de gravação inválida.');
      }
      const allowed = url.protocol === 'https:' || (base.protocol === 'http:' && base.hostname === url.hostname && url.protocol === 'http:');
      if (!value || !allowed || url.username || url.password) {
        throw new AttendeeError('O Attendee retornou uma URL de gravação inválida.');
      }
      const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
      const response = await fetch(url, { signal, redirect: 'error' });
      const size = Number(response.headers.get('content-length'));
      if (!response.ok || !response.body || size > MAX_RECORDING_BYTES) {
        await response.body?.cancel();
        throw new AttendeeError('O arquivo de gravação está indisponível ou excede o limite de 2 GB.');
      }
      const destination = join(directory, 'recording.mp4');
      const temporary = `${destination}.tmp`;
      let bytes = 0;
      try {
        await pipeline(Readable.fromWeb(response.body), async function* (source) {
          let header = Buffer.alloc(0);
          for await (const chunk of source) {
            bytes += chunk.length;
            if (bytes > MAX_RECORDING_BYTES) throw new AttendeeError('A gravação excede o limite de 2 GB.');
            if (header.length >= 8) {
              yield chunk;
              continue;
            }
            const needed = 8 - header.length;
            header = Buffer.concat([header, chunk.subarray(0, needed)]);
            if (header.length < 8) continue;
            if (header.toString('ascii', 4, 8) !== 'ftyp') throw new AttendeeError('O Attendee retornou um arquivo que não é MP4.');
            yield header;
            yield chunk.subarray(needed);
          }
          if (header.length < 8) throw new AttendeeError('A gravação do Attendee está incompleta.');
        }, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }), { signal });
        await rename(temporary, destination);
        return bytes;
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
  };
}
