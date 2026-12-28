// Turns the phone's own frequency readings (decibels) into what the charts draw.
export const COLS = 52;
const LOW = 45, HIGH = 15000;

// One row of the landscape: 0 to 1 for each step from bass to treble.
export function landscape(db, rate) {
  const row = new Float32Array(COLS + 1), hz = rate / 2 / db.length;
  for (let i = 0; i <= COLS; i++) {
    const f = LOW * (HIGH / LOW) ** (i / COLS);
    const from = f / hz, to = (f * (HIGH / LOW) ** (1 / COLS)) / hz;
    let top = -200;
    if (to - from < 1) {
      const a = Math.floor(from);
      top = db[a] + (db[a + 1] - db[a]) * (from - a);
      if (Math.round(from) >= from && Math.round(from) < to) top = Math.max(top, db[Math.round(from)]);
    } else for (let k = Math.ceil(from); k < to && k < db.length; k++) top = Math.max(top, db[k]);
    const level = (top + 82 + (i / COLS) * 14) / 68; // music has far less energy up high
    const edge = Math.min(1, Math.min(i, COLS - i) / 3 + 0.15);
    row[i] = Math.max(0, Math.min(1, level)) ** 1.9 * edge;
  }
  return row;
}

// How strongly each of the 12 notes is sounding, 0 to 1, starting at C.
export function notes(db, rate) {
  const out = new Float32Array(12), hz = rate / 2 / db.length;
  let top = -70;
  const from = Math.ceil(100 / hz), to = Math.min(db.length - 1, Math.floor(2100 / hz));
  for (let k = from; k < to; k++) top = Math.max(top, db[k]);
  for (let k = from; k < to; k++) {
    if (db[k] < top - 30 || db[k] <= db[k - 1] || db[k] < db[k + 1]) continue; // peaks only
    const bend = db[k - 1] - 2 * db[k] + db[k + 1];
    const f = (k + (bend ? (0.5 * (db[k - 1] - db[k + 1])) / bend : 0)) * hz;
    const note = Math.round(12 * Math.log2(f / 440) + 69) % 12;
    out[note] = Math.max(out[note], 1 - (top - db[k]) / 30);
  }
  return out;
}
