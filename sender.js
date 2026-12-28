// Runs on the PC page's audio thread: cuts the shared sound into the pieces the phone expects.
// Same format as the PC app: number (uint32), 120 stereo samples, then a copy of the piece from 8 earlier.
const FRAMES = 120, BACK = 8;

class Sender extends AudioWorkletProcessor {
  cur = new Int16Array(FRAMES * 2);
  past = Array.from({ length: BACK }, () => new Int16Array(FRAMES * 2));
  n = 0;
  seq = 0;

  process([input]) {
    const left = input[0], right = input[1] ?? left;
    for (let i = 0; i < (left?.length ?? 128); i++) {
      this.cur[this.n++] = left ? Math.round(Math.max(-1, Math.min(1, left[i])) * 32767) : 0;
      this.cur[this.n++] = left ? Math.round(Math.max(-1, Math.min(1, right[i])) * 32767) : 0;
      if (this.n === FRAMES * 2) this.flush();
    }
    return true;
  }

  flush() {
    const packet = new ArrayBuffer(4 + FRAMES * 8), old = this.past[this.seq % BACK];
    new DataView(packet).setUint32(0, this.seq, true);
    const samples = new Int16Array(packet, 4);
    samples.set(this.cur);
    samples.set(old, FRAMES * 2);
    old.set(this.cur);
    this.seq++;
    this.n = 0;
    this.port.postMessage(packet, [packet]);
  }
}
registerProcessor('pc-sender', Sender);
