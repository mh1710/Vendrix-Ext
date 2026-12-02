import { mkdir, open, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BYTES_PER_FRAME, SAMPLE_RATE } from '../extension/protocol.js';

const HEADER_SIZE = 44;

function wavHeader(bytes) {
  const header = Buffer.alloc(HEADER_SIZE);
  header.write('RIFF', 0);
  header.writeUInt32LE(bytes + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22); // Microphone, then Meet audio
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * BYTES_PER_FRAME, 28);
  header.writeUInt16LE(BYTES_PER_FRAME, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(bytes, 40);
  return header;
}

async function writeAll(file, buffer, position) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await file.write(buffer, offset, buffer.length - offset, position + offset);
    if (bytesWritten === 0) throw new Error('Could not write the recording');
    offset += bytesWritten;
  }
}

export async function createArchive(root, sessionId) {
  const directory = join(root, sessionId);
  await mkdir(root, { recursive: true, mode: 0o700 });
  await mkdir(directory, { mode: 0o700 });
  return {
    directory,
    async writeArtifact(filename, content) {
      const destination = join(directory, filename);
      await writeFile(`${destination}.tmp`, content, { mode: 0o600 });
      await rename(`${destination}.tmp`, destination);
    },
  };
}

export async function createRecording(root, sessionId) {
  const archive = await createArchive(root, sessionId);
  const { directory } = archive;
  const file = await open(join(directory, 'audio.wav'), 'wx', 0o600);
  let bytes = 0;
  let video;
  let videoBytes = 0;
  try {
    await writeAll(file, wavHeader(0), 0);
  } catch (error) {
    await file.close();
    throw error;
  }

  return {
    ...archive,
    get durationMs() { return Math.round(bytes / BYTES_PER_FRAME / SAMPLE_RATE * 1000); },
    get videoBytes() { return videoBytes; },
    async append(pcm) {
      await writeAll(file, pcm, HEADER_SIZE + bytes);
      bytes += pcm.length;
    },
    async appendVideo(chunk) {
      video ??= await open(join(directory, 'video.webm'), 'wx', 0o600);
      await writeAll(video, chunk, videoBytes);
      videoBytes += chunk.length;
    },
    async finalize() {
      try {
        await file.truncate(HEADER_SIZE + bytes);
        await writeAll(file, wavHeader(bytes), 0);
        await file.sync();
      } finally {
        try {
          await file.close();
        } finally {
          if (video) {
            try {
              await video.truncate(videoBytes);
              await video.sync();
            } finally {
              await video.close();
            }
          }
        }
      }
    },
  };
}
