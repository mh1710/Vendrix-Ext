export const STREAM_URL = 'ws://127.0.0.1:8787/v1/stream';
export const MEMORY_URL = 'ws://127.0.0.1:8787/v1/memory';
export const PORTAL_URL = 'http://127.0.0.1:8787/portal/';
export const PROTOCOL_VERSION = 2;
export const MEET_ROOM_PATH = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
export const SESSION_MODES = ['recording', 'transcription', 'analysis'];
export const MEETING_PROFILES = {
  general: 'Geral', prospecting: 'Prospecção', discovery: 'Diagnóstico', demo: 'Demonstração',
  negotiation: 'Negociação', contract: 'Revisão de contrato', partner: 'Parceria', internal: 'Reunião interna',
};
export const PARTICIPANT_ROLES = ['unassigned', 'seller', 'interlocutor', 'team', 'ignored'];
export const TRANSCRIPT_HISTORY_LIMIT = 100;
export const AUDIO_PACKET = 1;
export const VIDEO_PACKET = 2;
export const MAX_VIDEO_CHUNK_BYTES = 128 * 1024;
export const SAMPLE_RATE = 16_000;
export const SAMPLES_PER_BLOCK = SAMPLE_RATE / 10;
export const BYTES_PER_FRAME = 4;
export const SEQUENCE_BYTES = 4;

export function speakerLabel(speakerId, speakerName) {
  if (speakerName) return speakerName;
  if (speakerId === 'local') return 'Você';
  if (speakerId === 'remote-unknown') return 'Voz remota';
  const number = /^remote-(\d+)$/.exec(speakerId)?.[1];
  return number === undefined ? 'Participante' : `Participante ${Number(number) + 1}`;
}
