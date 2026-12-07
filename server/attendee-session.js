import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const STOPPING = new Set(['leaving', 'post_processing']);
const TERMINAL = new Set(['ended', 'fatal_error', 'data_deleted']);
const MAX_UPTIME_MS = 2 * 60 * 60 * 1000;
const UPDATED_AFTER_OVERLAP_MS = 15_000;

export function createAttendeeMeeting({
  client, meetingPath, sessionId, archive, transcriptionEnabled = true, onState, onProgress, onSegment, onWarning, onEnd,
}) {
  const controller = new AbortController();
  const segments = new Map();
  const createdAtMs = Date.now();
  let bot;
  let recordingStartMs;
  let recordingStopMs;
  let transcriptSince;
  let monitor;

  function updateBot(next) {
    const events = Array.isArray(next.events) ? next.events : [];
    const start = events.find((event) => event?.type === 'recording_permission_granted');
    const stop = events.find((event) => ['bot_left_meeting', 'meeting_ended'].includes(event?.type));
    recordingStartMs = Date.parse(start?.created_at) || recordingStartMs;
    if (!recordingStartMs && next.state === 'joined_recording') recordingStartMs = Date.now();
    recordingStopMs = Date.parse(stop?.created_at) || recordingStopMs;
    if (next.state !== bot?.state && !controller.signal.aborted) onState(next.state);
    bot = next;
  }

  function durationMs() {
    if (!recordingStartMs) return 0;
    return Math.max(0, (recordingStopMs ?? Date.now()) - recordingStartMs);
  }

  function publishTranscript(rows, origin = recordingStartMs ?? createdAtMs) {
    for (const row of rows) {
      const text = typeof row?.transcription?.transcript === 'string' ? row.transcription.transcript.trim() : '';
      const uuid = row?.speaker_uuid;
      const timestamp = row?.timestamp_ms;
      if (!text || typeof uuid !== 'string' || !uuid || !Number.isSafeInteger(timestamp) || timestamp < 0) continue;
      const speakerName = typeof row.speaker_name === 'string' ? row.speaker_name.trim().slice(0, 160) : '';
      const startMs = Math.max(0, timestamp - origin);
      const endMs = startMs + (Number.isSafeInteger(row.duration_ms) ? Math.max(0, row.duration_ms) : 0);
      const id = `attendee-${createHash('sha256').update(JSON.stringify([uuid, timestamp])).digest('hex').slice(0, 24)}`;
      const entry = { id, track: 'attendee', speakerId: `attendee-${uuid}`, speakerName, startMs, endMs, text, final: true };
      const previous = segments.get(id);
      if (previous && previous.text === text && previous.startMs === startMs &&
          previous.endMs === endMs && previous.speakerName === speakerName) continue;
      segments.set(id, entry);
      onSegment(entry, Boolean(previous));
    }
  }

  async function watch() {
    const { signal } = controller;
    let statusFailures = 0;
    let transcriptDelayed = false;
    let pendingTranscript;
    let warning = null;

    function updateWarning() {
      const message = statusFailures ? 'A Vendrix está tentando restabelecer o contato com o Attendee.'
        : transcriptDelayed ? 'A transcrição do Attendee está atrasada. O bot continua na reunião.' : null;
      if (message !== warning) {
        warning = message;
        onWarning(message);
      }
    }

    async function refreshTranscript() {
      const requestedAt = Date.now();
      try {
        const rows = await client.transcript(bot.id, { since: transcriptSince, signal });
        if (signal.aborted) return;
        publishTranscript(rows);
        transcriptSince = new Date(requestedAt - UPDATED_AFTER_OVERLAP_MS).toISOString();
        transcriptDelayed = false;
      } catch {
        if (signal.aborted) return;
        transcriptDelayed = true;
      }
      updateWarning();
    }

    try {
      while (!signal.aborted) {
        if (STOPPING.has(bot.state) || TERMINAL.has(bot.state)) {
          onEnd('attendee-ended');
          return;
        }
        if (Date.now() - createdAtMs >= MAX_UPTIME_MS) {
          onEnd('duration-limit');
          return;
        }
        if (transcriptionEnabled && bot.state === 'joined_recording' && !pendingTranscript) {
          pendingTranscript = refreshTranscript().finally(() => { pendingTranscript = undefined; });
        }
        onProgress(durationMs());
        try {
          await delay(client.pollMs * (statusFailures + 1), undefined, { signal });
          const next = await client.status(bot.id, signal);
          if (signal.aborted) return;
          updateBot(next);
          statusFailures = 0;
        } catch (error) {
          if (signal.aborted) return;
          if (!error.retryable || ++statusFailures >= 4) {
            onEnd('attendee-unavailable', 'A Vendrix perdeu contato com o Attendee e vai tentar retirar o bot.');
            return;
          }
        }
        updateWarning();
      }
    } finally {
      await pendingTranscript;
    }
  }

  async function finish() {
    controller.abort();
    await monitor;
    const stopRequestedAt = Date.now();
    const failures = {};
    const deadline = stopRequestedAt + client.finalizeMs;
    let leaveRequested = false;
    let leaveAttempts = 0;
    while (bot && !TERMINAL.has(bot.state) && Date.now() < deadline) {
      if (!STOPPING.has(bot.state) && !leaveRequested && leaveAttempts < 3) {
        leaveAttempts++;
        try {
          updateBot(await client.leave(bot.id));
          leaveRequested = true;
        } catch (error) {
          // O bot pode ter começado a sair entre a consulta de estado e o comando.
          if ([401, 403].includes(error.status)) break;
        }
      }
      if (TERMINAL.has(bot.state)) break;
      const waitMs = Math.min(client.pollMs, deadline - Date.now());
      if (waitMs <= 0) break;
      await delay(waitMs);
      try {
        updateBot(await client.status(bot.id));
      } catch (error) {
        if (!error.retryable) break;
      }
    }

    if (bot && !TERMINAL.has(bot.state)) {
      failures.bot = 'O Attendee não confirmou o fim da captura. Confira o bot no painel do provedor.';
    } else if (bot?.state === 'fatal_error') {
      failures.bot = 'O bot encontrou um erro. Confira a admissão na sala e os detalhes no Attendee.';
    }
    let videoBytes = 0;
    if (bot && bot.state !== 'data_deleted') {
      const transcript = transcriptionEnabled ? client.transcript(bot.id).catch(() => null) : null;
      const recording = client.recording(bot.id).catch(() => null);
      const download = recording.then(async (artifact) => {
        if (!artifact) return 0;
        try {
          return await client.downloadRecording(artifact.url, archive.directory);
        } catch {
          failures.video = 'O servidor não conseguiu baixar o MP4 do Attendee.';
          return 0;
        }
      });
      const [rows, artifact] = await Promise.all([transcript, recording]);
      const timestamp = artifact?.start_timestamp_ms;
      if (Number.isSafeInteger(timestamp) && timestamp > 0) recordingStartMs = timestamp;
      if (rows) publishTranscript(rows);
      if (transcriptionEnabled && (!rows || bot.transcription_state === 'failed' || bot.state !== 'ended')) {
        failures.transcript = 'A transcrição final do Attendee está incompleta ou indisponível.';
      }
      videoBytes = await download;
      if (!videoBytes) failures.video ??= 'O Attendee não disponibilizou um MP4 para esta sessão.';
    }
    recordingStopMs ??= stopRequestedAt;
    const entries = [...segments.values()];
    const transcription = !transcriptionEnabled ? 'disabled'
      : !entries.length ? 'missing' : failures.transcript ? 'partial' : 'complete';
    return {
      segments: entries,
      bot: bot ? { id: bot.id, state: bot.state } : null,
      durationMs: entries.reduce((ms, entry) => Math.max(ms, entry.endMs), durationMs()),
      videoBytes, transcription, failures,
    };
  }

  return {
    get startedAtMs() { return recordingStartMs; },
    async open() {
      const details = await client.create(meetingPath, sessionId, { transcriptionEnabled });
      // O estado inicial é entregue junto da confirmação da sessão.
      bot = details;
      updateBot(details);
      return { id: bot.id, state: bot.state };
    },
    start() { monitor = watch(); },
    finish,
  };
}
