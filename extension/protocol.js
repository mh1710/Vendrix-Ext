export const STREAM_URL = 'ws://127.0.0.1:8787/v1/stream';
export const MEMORY_URL = 'ws://127.0.0.1:8787/v1/memory';
export const PROTOCOL_VERSION = 2;
export const AUDIO_PACKET = 1;
export const VIDEO_PACKET = 2;
export const MAX_VIDEO_CHUNK_BYTES = 128 * 1024;
export const SAMPLE_RATE = 16_000;
export const SAMPLES_PER_BLOCK = SAMPLE_RATE / 10;
export const BYTES_PER_FRAME = 4;
export const SEQUENCE_BYTES = 4;

export function speakerLabel(speakerId) {
  if (speakerId === 'local') return 'Você';
  if (speakerId === 'remote-unknown') return 'Voz remota';
  return `Participante ${Number(speakerId.slice('remote-'.length)) + 1}`;
}
