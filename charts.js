// Draws the dashboard. Everything that moves here comes from the sound playing or the pieces arriving.
import { CLEAN, RESCUED, LOST } from './tracker.js?v=4';
import { COLS, landscape, notes } from './listen.js';

const ROWS = 34, ROW_MS = 60, MIX_ROWS = 134;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const COLORS = ['card', 'ink', 'mut', 'line', 'sound', 'delay', 'net', 'warn', 'bad', 'h0', 'h1', 'h2', 'h3', 'h4'];
const $ = (id) => document.getElementById(id);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
const css = (c) => `rgb(${c.map(Math.round)})`;
const ease = (u) => u * u * (3 - 2 * u);
const setText = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const dark = matchMedia('(prefers-color-scheme: dark)');
const visible = new Set();
let color, ramp, blockShades;

function readTheme() {
  const style = getComputedStyle(document.documentElement);
  // Browsers may shorten #ffffff to #fff.
  const full = (h) => (h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h);
  color = Object.fromEntries(COLORS.map((n) => [n, full(style.getPropertyValue('--' + n).trim())]));
  const stops = [0, 1, 2, 3, 4].map((i) => rgb(color['h' + i]));
  ramp = Array.from({ length: 64 }, (_, i) => { const f = (i / 63) * 4, j = Math.min(3, Math.floor(f)); return mix(stops[j], stops[j + 1], f - j); });
  const card = rgb(color.card);
  blockShades = Object.fromEntries(['net', 'warn', 'bad'].map((k) => [k, Array.from({ length: 16 }, (_, i) => {
    const c = mix(card, rgb(color[k]), 0.16 + (0.84 * i) / 15);
    return [mix(c, [255, 255, 255], 0.16), mix(c, [8, 10, 14], 0.14), mix(c, [8, 10, 14], 0.36)];
  })]));
}

function paper(id) {
  const c = $(id), h = +(c.dataset.h ??= c.getAttribute('height')), d = Math.min(3, Math.max(2, devicePixelRatio)), w = c.clientWidth;
  c.style.height = h + 'px';
  if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = h * d; }
  const x = c.getContext('2d');
  x.setTransform(d, 0, 0, d, 0, 0);
  x.clearRect(0, 0, w, h);
  return [x, w, h];
}

// The two 3D charts: flat-coloured four-cornered shapes, painted back to front on the graphics chip.
function solid(id, shapes) {
  const c = $(id), h = +c.getAttribute('height'), data = new Float32Array(shapes * 30);
  c.style.height = h + 'px';
  let g, size, n = 0;
  const setup = () => {
    g = c.getContext('webgl', { antialias: true, alpha: true });
    if (!g) return;
    const shader = (kind, src) => { const s = g.createShader(kind); g.shaderSource(s, src); g.compileShader(s); return s; };
    const p = g.createProgram();
    g.attachShader(p, shader(g.VERTEX_SHADER, 'attribute vec2 p;attribute vec3 c;uniform vec2 s;varying vec3 v;void main(){v=c;gl_Position=vec4(p.x/s.x*2.-1.,1.-p.y/s.y*2.,0,1);}'));
    g.attachShader(p, shader(g.FRAGMENT_SHADER, 'precision mediump float;varying vec3 v;void main(){gl_FragColor=vec4(v,1);}'));
    g.bindAttribLocation(p, 0, 'p');
    g.bindAttribLocation(p, 1, 'c');
    g.linkProgram(p);
    g.useProgram(p);
    size = g.getUniformLocation(p, 's');
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.enableVertexAttribArray(0);
    g.enableVertexAttribArray(1);
    g.vertexAttribPointer(0, 2, g.FLOAT, false, 20, 0);
    g.vertexAttribPointer(1, 3, g.FLOAT, false, 20, 8);
  };
  setup();
  // iPhones may drop graphics memory for pages in the background.
  c.addEventListener('webglcontextlost', (e) => e.preventDefault());
  c.addEventListener('webglcontextrestored', setup);
  const corner = (x, y, k) => { data[n++] = x; data[n++] = y; data[n++] = k[0] / 255; data[n++] = k[1] / 255; data[n++] = k[2] / 255; };
  return {
    h,
    get w() { return c.clientWidth; },
    shape(ax, ay, bx, by, cx, cy, dx, dy, k) { corner(ax, ay, k); corner(bx, by, k); corner(cx, cy, k); corner(ax, ay, k); corner(cx, cy, k); corner(dx, dy, k); },
    show() {
      const w = c.clientWidth, d = Math.min(2, Math.max(1.5, devicePixelRatio)), count = n / 5, used = data.subarray(0, n);
      n = 0;
      if (!g || g.isContextLost()) return;
      if (c.width !== Math.round(w * d)) { c.width = Math.round(w * d); c.height = h * d; }
      g.viewport(0, 0, c.width, c.height);
      g.uniform2f(size, w, h);
      g.clear(g.COLOR_BUFFER_BIT);
      g.bufferData(g.ARRAY_BUFFER, used, g.DYNAMIC_DRAW);
      g.drawArrays(g.TRIANGLES, 0, count);
    },
  };
}

export class Charts {
  // source() gives { tracker, ears, delay } while listening, otherwise null.
  constructor(source) {
    this.source = source;
    this.yaw = -0.5;
    this.noteLevels = new Float32Array(12);
    this.stereoGain = 1;
    this.rowAt = this.quietSince = performance.now();
    this.clear();
    readTheme();
    dark.addEventListener('change', () => { readTheme(); this.still = false; });
    addEventListener('resize', () => { this.still = false; });
    this.land = solid('land', ROWS * COLS);
    this.blocks = solid('blocks', 1200);
    const watch = new IntersectionObserver((all) => {
      all.forEach((e) => visible[e.isIntersecting ? 'add' : 'delete'](e.target.id));
      this.still = false;
    }, { rootMargin: '60px' });
    document.querySelectorAll('canvas').forEach((c) => watch.observe(c));
    this.dragging();
    let last = 0, usual = 16;
    const frame = (now) => {
      requestAnimationFrame(frame);
      // The sound matters more than the pictures: draw less often when the phone is struggling.
      const gap = calm.matches ? 1000 : usual > 24 ? 32 : 0;
      if (now - last < gap) return;
      usual += (Math.min(60, now - last) - usual) * 0.05;
      last = now;
      this.draw(now);
    };
    requestAnimationFrame(frame);
  }

  clear() {
    this.rows = Array.from({ length: ROWS + 2 }, () => new Float32Array(COLS + 1));
    this.mixRows = Array.from({ length: MIX_ROWS + 2 }, () => [0, 0, 0]);
  }

  dragging() {
    const c = $('land');
    let from = null;
    c.onpointerdown = (e) => { from = [e.clientX, this.yaw]; c.setPointerCapture(e.pointerId); };
    c.onpointermove = (e) => {
      if (!from) return;
      this.yaw = Math.max(-0.95, Math.min(0.95, from[1] + (e.clientX - from[0]) * 0.006));
      this.still = false;
    };
    c.onpointerup = c.onpointercancel = () => { from = null; };
  }

  draw(now) {
    const s = this.source();
    if (!s) {
      if (this.still) return; // nothing playing, nothing moves
      if (this.playing) { this.clear(); this.playing = false; }
      this.drawLand(0);
      this.still = visible.has('land') && this.land.w > 0;
      return;
    }
    this.playing = true;
    this.still = false;
    this.listen(now, s.ears);
    const part = Math.min(1, (now - this.rowAt) / ROW_MS);
    if (visible.has('land')) this.drawLand(part);
    if (visible.has('trip')) this.drawTrip(now, s.tracker);
    if (visible.has('notes')) this.drawNotes(now, s.ears);
    if (visible.has('stereo')) this.drawStereo(s.ears);
    if (visible.has('blocks')) this.drawBlocks(now, s.tracker);
    if (visible.has('wifi')) this.drawWifi(now, s.tracker);
    if (visible.has('timing')) this.drawTiming(now, s.tracker);
    if (visible.has('mix')) this.drawMix(part);
    if (now - (this.numbersAt ?? 0) > 500) { this.numbersAt = now; this.numbers(now, s); }
  }

  listen(now, ears) {
    const steps = Math.floor((now - this.rowAt) / ROW_MS);
    if (steps < 1) return;
    this.rowAt = steps > ROWS ? now : this.rowAt + steps * ROW_MS;
    const row = landscape(ears.quick(), ears.rate), sum = [0, 0, 0], count = [0, 0, 0];
    row.forEach((v, i) => { const b = i < COLS * 0.3 ? 0 : i < COLS * 0.7 ? 1 : 2; sum[b] += v; count[b]++; });
    if (Math.max(...row) > 0.01) this.quietSince = now;
    const parts = sum.map((v, b) => Math.sqrt(v / count[b]));
    for (let i = 0; i < Math.min(steps, ROWS); i++) {
      this.rows.pop(); this.rows.unshift(row);
      this.mixRows.pop(); this.mixRows.unshift(parts);
    }
  }

  drawLand(part) {
    const { land, rows } = this, w = land.w, h = land.h, cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), card = rgb(color.card), pts = [];
    for (let r = 0; r <= ROWS; r++) {
      const z = ((r + part) / ROWS) * 1.7 - 0.85, line = new Float32Array((COLS + 1) * 2);
      for (let i = 0; i <= COLS; i++) {
        const x = ((i / COLS) * 2 - 1) * 1.02, rx = x * cy - z * sy, rz = x * sy + z * cy, near = 2.9 / (3.1 + rz);
        line[i * 2] = w / 2 + rx * near * w * 0.385;
        line[i * 2 + 1] = h * 0.665 - rz * near * 44 - rows[r][i] * near * 104;
      }
      pts.push(line);
    }
    const step = this.yaw > 0 ? -1 : 1, start = this.yaw > 0 ? COLS - 1 : 0;
    for (let r = ROWS - 1; r >= 0; r--) {
      const fade = Math.min(1, (ROWS - r - part) / 9) * Math.min(1, (r + part + 0.4) / 1.4), p = pts[r], q = pts[r + 1], a = rows[r], b = rows[r + 1];
      for (let k = 0; k < COLS; k++) {
        const i = start + k * step, high = (a[i] + a[i + 1] + b[i] + b[i + 1]) / 4, slope = (b[i] - a[i]) * 0.5 + (a[i + 1] - a[i]) * 0.35;
        const ground = i % 4 && r % 3 ? 0.05 : 0.12; // a faint grid, so the ground can be seen in silence
        const shade = ramp[Math.max(0, Math.min(63, Math.round((ground + high + slope * 0.35) * 63)))];
        land.shape(p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], q[i * 2 + 2], q[i * 2 + 3], q[i * 2], q[i * 2 + 1], mix(card, shade, fade));
      }
    }
    land.show();
  }

  // Shown 20 times slower than real. A dot stands for 20 pieces, or more when the delay is long, so there is
  // room for all of them. It shows the worst that happened to its pieces.
  drawTrip(now, t) {
    const [x, w, h] = paper('trip'), m = h / 2, z = [0, 0.17, 0.38, 0.82, 1].map((f) => f * w);
    x.fillStyle = color.line;
    x.globalAlpha = 0.6;
    x.beginPath();
    x.roundRect(z[0], m - 22, z[1] - z[0], 44, 12);
    x.roundRect(z[2], 2, z[3] - z[2], h - 4, 14);
    x.roundRect(z[3] + 6, m - 22, z[4] - z[3] - 6, 44, 12);
    x.fill();
    const head = t.head(now) - 48, [pc, air, safe, phone] = this.delay ?? [10, 5, 120, 15]; // 48 back: old enough to know their fate
    const t1 = pc, t2 = pc + Math.max(5, air), t3 = t2 + safe, t4 = t3 + phone;
    const per = 20 * 2 ** Math.max(0, Math.ceil(Math.log2(t4 / 300))), first = Math.floor(head / per);
    setText('dot', `1 dot = ${per} pieces`);
    for (let i = 0; i < 200; i++) {
      const n = first - i, age = ((head / per - n) * per) / 8;
      if (age > t4 || n * per < t.first) break;
      let kind = CLEAN;
      for (let k = 0; k < per; k++) kind = Math.max(kind, t.kind(n * per + k));
      const lane = n % 7, y = m + (lane - 3) * ((h - 30) / 6.6), safeAt = kind === RESCUED ? Math.min(t3 - 1, t2 + 20) : t2;
      let px, py, alpha = 1;
      if (age < t1) { px = 8 + ((z[1] - 12) * age) / t1; py = m; } else if (age < safeAt) {
        const u = (age - t1) / (safeAt - t1);
        px = z[1] + (z[2] - z[1] + 6) * ease(u);
        py = m + (y - m) * ease(u) + Math.sin(u * Math.PI) * (kind === RESCUED ? (lane > 3 ? 32 : -32) : 0);
        if (kind === LOST) { px = z[1] + (z[2] - z[1]) * 0.55 * Math.min(1, u * 1.4); py = m + u * u * (h / 2 + 10); alpha = 1 - u * 0.5; }
      } else if (kind === LOST) continue;
      else if (age < t3) {
        const u = (age - safeAt) / (t3 - safeAt);
        px = z[2] + 8 + (z[3] - z[2] - 12) * u;
        py = y + (m - y) * ease(Math.max(0, (u - 0.86) / 0.14));
      } else { const u = (age - t3) / phone; px = z[3] + (z[4] - z[3] - 8) * u; py = m; alpha = Math.min(1, (1 - u) * 3); }
      x.globalAlpha = Math.max(0, alpha);
      x.fillStyle = kind === LOST ? color.bad : kind === RESCUED ? color.warn : color.delay;
      x.beginPath();
      x.arc(px, py, kind === CLEAN ? 3.6 : 4.4, 0, 7);
      x.fill();
    }
    x.globalAlpha = 1;
  }

  drawNotes(now, ears) {
    if (now - (this.notesAt ?? 0) > 50) {
      this.notesAt = now;
      notes(ears.fine(), ears.rate).forEach((v, i) => { this.noteLevels[i] += (v - this.noteLevels[i]) * (v > this.noteLevels[i] ? 0.5 : 0.15); });
    }
    const [x, w, h] = paper('notes'), level = this.noteLevels, cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 21, ties = [];
    const at = (i, d) => { const a = -Math.PI / 2 + (i * Math.PI) / 6; return [cx + Math.cos(a) * d, cy + Math.sin(a) * d]; };
    const top = level.indexOf(Math.max(...level)), sounding = level[top] > 0.25;
    for (let i = 0; i < 12; i++) {
      for (let j = i + 1; j < 12; j++) {
        const p = Math.max(0, level[i] - 0.25) * Math.max(0, level[j] - 0.25) * 1.7;
        if (p > 0.01) ties.push([p, i, j]);
      }
    }
    ties.sort((a, b) => a[0] - b[0]);
    x.lineCap = 'round';
    for (const [p, i, j] of ties) {
      x.strokeStyle = css(ramp[Math.round(20 + Math.min(1, p) * (dark.matches ? 36 : 18))]);
      x.globalAlpha = Math.min(1, 0.25 + p);
      x.lineWidth = 1 + p * 6;
      x.beginPath();
      x.moveTo(...at(i, r - 5));
      x.quadraticCurveTo(cx, cy, ...at(j, r - 5));
      x.stroke();
    }
    x.globalAlpha = 1;
    x.font = '500 11px "Funnel Display"';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const dot = (i, size, fill) => { x.fillStyle = fill; x.beginPath(); x.arc(...at(i, r), size, 0, 7); x.fill(); };
    for (let i = 0; i < 12; i++) {
      const size = 3 + level[i] * 5;
      dot(i, size + 2.5, color.card);
      dot(i, size, level[i] > 0.2 ? color.sound : color.line);
      x.fillStyle = sounding && i === top ? color.ink : color.mut;
      x.fillText(NAMES[i], ...at(i, r + 14));
    }
    if (now - (this.namedAt ?? 0) > 350) { this.namedAt = now; setText('note', sounding ? NAMES[top] : ''); }
  }

  drawStereo(ears) {
    const [x, w, h] = paper('stereo'), cx = w / 2, cy = h / 2, r = Math.min(w, h) / 2 - 2, [left, right] = ears.sides();
    x.strokeStyle = color.line;
    x.lineWidth = 1.2;
    for (const f of [1, 0.5]) {
      x.beginPath();
      x.moveTo(cx, cy - r * f); x.lineTo(cx + r * f, cy); x.lineTo(cx, cy + r * f); x.lineTo(cx - r * f, cy);
      x.closePath();
      x.stroke();
    }
    let peak = 0;
    for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]) + Math.abs(right[i]));
    if (peak < 0.0005) return;
    const want = Math.min(12, 0.95 / peak); // quiet music still fills the shape
    this.stereoGain += (want - this.stereoGain) * (want < this.stereoGain ? 0.6 : 0.03);
    const size = this.stereoGain * r, parts = 22, each = Math.floor(960 / parts), end = left.length - 1;
    x.globalCompositeOperation = dark.matches ? 'lighter' : 'multiply';
    x.lineWidth = 1.1;
    x.lineJoin = 'round';
    for (let p = parts - 1; p >= 0; p--) {
      const f = 1 - p / parts;
      x.strokeStyle = css(ramp[Math.round(14 + f * (dark.matches ? 30 : 22))]);
      x.globalAlpha = 0.08 + 0.62 * f * f;
      x.beginPath();
      for (let i = 0; i <= each; i++) {
        const k = end - p * each - i, dx = (right[k] - left[k]) * size, dy = (left[k] + right[k]) * size, over = Math.max(1, (Math.abs(dx) + Math.abs(dy)) / r);
        x[i ? 'lineTo' : 'moveTo'](cx + dx / over, cy - dy / over);
      }
      x.stroke();
    }
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
  }

  drawBlocks(now, t) {
    const { blocks } = this, w = blocks.w, h = blocks.h, side = 20, hw = (w / 2 / side) * 0.94, hh = hw * 0.46, oy = h - 8 - 2 * side * hh;
    const head = t.head(now) - 24, whole = Math.floor(head); // 24 back: old enough to know if it was rescued
    for (let i = 0; i < 400; i++) {
      const n = whole - ((((whole - i) % 400) + 400) % 400), age = Math.min(1, (head - n) / 400), kind = t.kind(n), odd = kind === RESCUED || kind === LOST;
      const row = Math.floor(i / side), col = i % side, tall = 2 + t.loud(n) * (1 - age) ** 0.6 * 46 + (odd ? 6 : 0);
      const shade = blockShades[kind === LOST ? 'bad' : odd ? 'warn' : 'net'][odd ? 15 : Math.round((1 - age) ** 1.3 * 15)];
      const x = w / 2 + (col - row) * hw, y = oy + (col + row + 1) * hh - tall, a = hw * 0.88, b = hh * 0.88;
      blocks.shape(x - a, y, x, y + b, x, y + b + tall, x - a, y + tall, shade[1]);
      blocks.shape(x + a, y, x, y + b, x, y + b + tall, x + a, y + tall, shade[2]);
      blocks.shape(x, y - b, x + a, y, x, y + b, x - a, y, shade[0]);
    }
    blocks.show();
  }

  drawWifi(now, t) {
    const [x, w, h] = paper('wifi'), cx = w / 2, cy = h / 2, last = t.seconds.length - 1;
    const into = Math.max(0, Math.min(1, (t.head(now) - 24 - t.first) / 400 - (last - t.base)));
    for (let i = 239; i >= 0; i--) {
      const turn = (i + into) / 60, a = -Math.PI / 2 - turn * 2 * Math.PI, r = (Math.min(w, h) / 2 - 5) * (1 - turn * 0.208), s = t.seconds[last - i];
      const kind = !s ? 'line' : s.lost ? 'bad' : s.rescued ? 'warn' : 'net', loud = kind === 'bad' || kind === 'warn';
      x.fillStyle = color[kind];
      x.beginPath();
      x.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, i === 0 ? 4.5 : (loud ? 3.4 : s ? 2.5 : 1.4) * (1 - turn * 0.13), 0, 7);
      x.fill();
    }
  }

  // The PC hands sound over in 10 ms batches, so being a few ms early or late is normal.
  drawTiming(now, t) {
    const [x, w, h] = paper('timing'), low = -15, high = 45, bins = 26, wide = w / bins, tall = new Uint8Array(bins), head = Math.floor(t.head(now));
    const at = (ms) => ((ms - low) / (high - low)) * w;
    x.fillStyle = color.net;
    x.globalAlpha = 0.12;
    x.beginPath();
    x.roundRect(at(-10), 0, at(10) - at(-10), h, 6);
    x.fill();
    x.globalAlpha = 1;
    x.fillStyle = color.line;
    x.fillRect(0, h - 1, w, 1);
    let sum = 0, count = 0;
    for (let i = 170; i >= 0; i--) {
      const n = head - (head % 7) - i * 7, ms = t.late(n);
      if (Number.isNaN(ms)) continue;
      sum += Math.abs(ms);
      count++;
      const b = Math.max(0, Math.min(bins - 1, Math.floor(((ms - low) / (high - low)) * bins))), y = h - 4 - tall[b]++ * 3, fallen = Math.min(1, ((head - n) / 90) ** 2);
      x.fillStyle = ms > 10 ? color.warn : color.net;
      x.beginPath();
      x.arc((b + 0.5) * wide, Math.max(2, y * fallen), 1.8, 0, 7);
      x.fill();
    }
    this.spread = count ? sum / count : 0;
  }

  drawMix(part) {
    const [x, w, h] = paper('mix'), edges = [[], [], [], []];
    for (let i = 0; i <= MIX_ROWS + 1; i++) {
      const m = this.mixRows[i], px = w - ((i + part - 1) * w) / (MIX_ROWS - 1);
      let y = h / 2 + (m[0] + m[1] + m[2]) * 19 + 2;
      edges[0].push([px, y]);
      for (let b = 0; b < 3; b++) { y -= m[b] * 38 + 1.3; edges[b + 1].push([px, y]); }
    }
    ['h3', 'h2', 'h1'].forEach((name, b) => {
      x.fillStyle = color[name];
      x.beginPath();
      edges[b].forEach(([px, y], i) => x[i ? 'lineTo' : 'moveTo'](px, y - 0.5));
      for (let i = MIX_ROWS + 1; i >= 0; i--) x.lineTo(edges[b + 1][i][0], edges[b + 1][i][1] + 0.5);
      x.fill();
    });
  }

  numbers(now, { tracker: t, delay }) {
    if (delay) {
      this.delay = delay;
      const shown = delay.map(Math.round);
      setText('delay', String(shown.reduce((a, b) => a + b)));
      shown.forEach((v, i) => setText('d' + i, v + ' ms'));
    }
    const minute = t.lastSeconds(60), pieces = Math.min(60, t.seconds.length) * 400 || 1, run = t.longestClean, missing = t.rescued + t.lost;
    setText('rescued', String(minute.rescued));
    setText('lost', String(minute.lost));
    setText('arrived', minute.lost ? (Math.floor((1 - minute.lost / pieces) * 1000) / 10).toFixed(1) + '%' : '100%');
    setText('spread', '±' + (this.spread ?? 0).toFixed(1) + ' ms');
    setText('played', t.received.toLocaleString('en-US'));
    setText('data', ((t.received * 964) / 1e6).toFixed(1) + ' MB');
    setText('clean', run < 60 ? `${run} s` : `${Math.floor(run / 60)} m ${run % 60} s`);
    setText('saved', missing ? Math.floor((100 * t.rescued) / missing) + '%' : 'None missing');
    setText('turn', now - this.quietSince > 3000 ? 'Play something on your PC' : 'Drag to turn it');
  }
}
