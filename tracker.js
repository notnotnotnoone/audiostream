// Follows what happened to every 2.5 ms piece of sound, for the charts.
export const WAITING = 0, CLEAN = 1, RESCUED = 2, LOST = 3;

const KEEP = 32768, BACK = 8, SETTLE = 24, RESTART = 2000, PIECE_MS = 2.5, PER_SECOND = 400;

export class Tracker {
  constructor() {
    this.seqs = new Float64Array(KEEP).fill(-1);
    this.kinds = new Uint8Array(KEEP);
    this.louds = new Float32Array(KEEP);
    this.lates = new Float32Array(KEEP);
    this.seconds = []; // {rescued, lost} for each second listened
    this.received = this.rescued = this.lost = 0;
    this.longestClean = this.cleanRun = 0;
    this.newest = -1;
  }

  // room: how late in ms a piece may be and still be heard.
  packet(seq, now, loud, room = 0) {
    this.received++;
    if (this.newest < 0 || Math.abs(seq - this.newest) > RESTART) this.begin(seq, now);
    const lateness = now - seq * PIECE_MS - this.offset;
    this.offset += Math.max(-1, Math.min(1, lateness)) * 0.02;
    if (this.kind(seq) === WAITING) this.mark(seq, CLEAN, loud);
    if (lateness < room) { this.save(seq, loud); this.save(seq - BACK, loud); }
    this.lates[seq % KEEP] = lateness;
    if (seq - BACK >= this.first && this.kind(seq - BACK) === WAITING) this.mark(seq - BACK, RESCUED, loud);
    if (seq > this.newest) this.newest = seq;
    while (this.settled < this.newest - SETTLE) this.settle(this.settled++);
  }

  // It was given up on, but was sent again and arrived in time after all.
  save(seq, loud) {
    if (seq < this.first || this.kind(seq) !== LOST) return;
    this.mark(seq, RESCUED, loud);
    const second = this.seconds[this.base + Math.floor((seq - this.first) / PER_SECOND)];
    this.lost--; second.lost--;
    this.rescued++; second.rescued++;
  }

  begin(seq, now) {
    this.first = this.settled = seq;
    this.newest = seq;
    this.offset = now - seq * PIECE_MS;
    this.base = this.seconds.length;
    this.seqs.fill(-1);
  }

  mark(seq, kind, loud) {
    const i = seq % KEEP;
    this.seqs[i] = seq;
    this.kinds[i] = kind;
    this.louds[i] = loud;
    this.lates[i] = NaN;
  }

  settle(seq) {
    const at = this.base + Math.floor((seq - this.first) / PER_SECOND);
    while (this.seconds.length <= at) {
      const last = this.seconds.at(-1);
      if (last) this.cleanRun = last.rescued + last.lost ? 0 : this.cleanRun + 1;
      this.longestClean = Math.max(this.longestClean, this.cleanRun);
      this.seconds.push({ rescued: 0, lost: 0 });
    }
    if (this.kind(seq) === WAITING) {
      this.mark(seq, LOST, 0);
      this.lost++;
      this.seconds[at].lost++;
    } else if (this.kind(seq) === RESCUED) {
      this.rescued++;
      this.seconds[at].rescued++;
    }
  }

  kind(seq) { return this.seqs[seq % KEEP] === seq ? this.kinds[seq % KEEP] : WAITING; }
  loud(seq) { return this.seqs[seq % KEEP] === seq ? this.louds[seq % KEEP] : 0; }
  late(seq) { return this.seqs[seq % KEEP] === seq ? this.lates[seq % KEEP] : NaN; }

  // The piece arriving right now, moving smoothly between arrivals. Never runs far past a freeze.
  head(now) {
    return this.newest < 0 ? -1 : Math.min(this.newest + 6, (now - this.offset) / PIECE_MS);
  }

  lastSeconds(count) {
    const sum = { rescued: 0, lost: 0 };
    for (const s of this.seconds.slice(-count)) { sum.rescued += s.rescued; sum.lost += s.lost; }
    return sum;
  }
}
