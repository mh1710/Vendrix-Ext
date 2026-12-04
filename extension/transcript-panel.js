import { speakerLabel } from './protocol.js';

function createRow(document) {
  const element = document.createElement('li');
  const header = document.createElement('div');
  header.className = 'line-header';
  const speaker = document.createElement('span');
  speaker.className = 'speaker';
  const time = document.createElement('span');
  time.className = 'timestamp';
  const words = document.createElement('p');
  header.append(speaker, time);
  element.append(header, words);
  return { element, speaker, time, words };
}

export function bindTranscriptPanel(list, hint, formatTime) {
  const rows = new Map();

  return function render(finalSegments, partialSegments) {
    const items = [...finalSegments.values(), ...partialSegments.values()].sort((a, b) => a.startMs - b.startMs);
    const stickToBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 42;
    const visibleIds = new Set(items.map((segment) => segment.id));
    for (const [id, row] of rows) {
      if (visibleIds.has(id)) continue;
      row.element.remove();
      rows.delete(id);
    }

    let next = list.firstElementChild;
    for (const segment of items) {
      let row = rows.get(segment.id);
      if (!row) {
        row = createRow(list.ownerDocument);
        rows.set(segment.id, row);
      }
      const previous = row.segment;
      if (previous !== segment) {
        if (previous?.final !== segment.final) row.element.dataset.partial = String(!segment.final);
        if (!previous || previous.speakerId !== segment.speakerId || previous.speakerName !== segment.speakerName) {
          row.speaker.textContent = speakerLabel(segment.speakerId, segment.speakerName);
        }
        if (previous?.startMs !== segment.startMs) row.time.textContent = formatTime(segment.startMs);
        if (previous?.text !== segment.text) row.words.textContent = segment.text;
        row.segment = segment;
      }
      if (row.element !== next) list.insertBefore(row.element, next);
      next = row.element.nextElementSibling;
    }

    hint.hidden = items.length > 0;
    if (stickToBottom) list.scrollTop = list.scrollHeight;
  };
}
