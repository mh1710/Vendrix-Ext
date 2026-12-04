import { AUDIO_PACKET, BYTES_PER_FRAME, SAMPLES_PER_BLOCK, SEQUENCE_BYTES } from './protocol.js';

const HEADER_BYTES = 1 + SEQUENCE_BYTES;

class VendrixAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sequence = 0;
    this.position = 0;
    this.stopped = false;
    this.allocate();
    this.port.onmessage = ({ data }) => {
      if (data !== 'flush' || this.stopped) return;
      this.stopped = true;
      if (this.position > 0) this.emitBlock();
      this.port.postMessage({ type: 'flushed' });
      this.port.close();
    };
  }

  allocate() {
    this.block = new ArrayBuffer(HEADER_BYTES + SAMPLES_PER_BLOCK * BYTES_PER_FRAME);
    this.view = new DataView(this.block);
    this.view.setUint8(0, AUDIO_PACKET);
    this.peaks = [0, 0];
  }

  emitBlock() {
    this.view.setUint32(1, this.sequence++, true);
    const block = this.position === SAMPLES_PER_BLOCK
      ? this.block
      : this.block.slice(0, HEADER_BYTES + this.position * BYTES_PER_FRAME);
    this.port.postMessage({ type: 'audio', block, peaks: this.peaks }, [block]);
    this.position = 0;
    if (!this.stopped) this.allocate();
  }

  process(inputs, outputs) {
    if (this.stopped) return false;
    const mic = inputs[0][0];
    const meet = inputs[1][0];
    // The output stays silent. The Meet audio is played through a separate graph.
    for (let index = 0; index < outputs[0][0].length; index++) {
      const local = Math.max(-1, Math.min(1, mic?.[index] ?? 0));
      const remote = Math.max(-1, Math.min(1, meet?.[index] ?? 0));
      this.peaks[0] = Math.max(this.peaks[0], Math.abs(local));
      this.peaks[1] = Math.max(this.peaks[1], Math.abs(remote));
      const offset = HEADER_BYTES + this.position * BYTES_PER_FRAME;
      this.view.setInt16(offset, local * (local < 0 ? 32768 : 32767), true);
      this.view.setInt16(offset + 2, remote * (remote < 0 ? 32768 : 32767), true);
      if (++this.position === SAMPLES_PER_BLOCK) this.emitBlock();
    }
    return true;
  }
}

registerProcessor('vendrix-pcm', VendrixAudioProcessor);
