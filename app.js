import { parseFragment, icePassword, buildAnswer } from './handshake.js';
import { nextState } from './session.js';
import { Tracker } from './tracker.js?v=4';
import { Charts } from './charts.js?v=4';

const SCREENS = {
  ready: ['Listen to your PC', 'Listen'],
  connecting: ['Connecting…', 'Stop'],
  playing: ['Playing from your PC', 'Stop'],
  retrying: ['Reconnecting…', 'Stop'],
  lost: ["Can't find your PC. Open Audiostream on it and scan the code again.", 'Try again'],
  replaced: ['Another phone is listening now.', 'Listen here'],
  nocode: ['Open Audiostream on your PC and scan the code.', ''],
  oldpc: ['Update Audiostream on your PC.', ''],
};
const RETRY_MS = [1000, 2000, 4000, 8000], ANSWER_MS = 6000, SILENT_MS = 2500, PC_MS = 10;
const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } },
};

let state = 'ready', target, smooth = Math.max(0, Math.min(1, +(store.get('smooth') ?? 0.6) || 0));
let ctx, player, ears, link = null, tracker = null, playerStats = {}, roundTrip = 10;
let waitingSince = 0, tries = 0, retryTimer, startedAt = 0, lastProblem = '', wake = null;

const active = () => ['connecting', 'playing', 'retrying', 'lost'].includes(state);

function show() {
  const [text, button] = SCREENS[state], busy = state === 'playing' || state === 'retrying';
  document.body.dataset.state = state;
  $('title').textContent = busy ? text : 'Audiostream';
  $('text').textContent = text;
  $('go').textContent = button;
}

function happen(event) {
  const before = state;
  state = nextState(state, event);
  if (state === before) return;
  if (state === 'connecting' || state === 'retrying') waitingSince = performance.now();
  if (state === 'playing') {
    tries = 0;
    startedAt ||= Date.now();
    keepScreenOn();
  }
  if (!active()) {
    hangUp();
    clearTimeout(retryTimer);
    ctx?.suspend();
    tracker = null;
    startedAt = 0;
    wake?.release().catch(() => {});
  }
  show();
  if (before !== 'retrying') scrollTo(0, 0);
}

// ---- Sound ----

async function wakeSound() {
  if (ctx && player) await ctx.resume();
  else {
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // plays even with the ring switch on silent
    ctx ??= new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    const awake = ctx.resume(); // has to start inside the tap
    ctx.onstatechange = () => { if (ctx.state !== 'running' && active()) ctx.resume().catch(() => {}); };
    await ctx.audioWorklet.addModule('player.js?v=3');
    player = new AudioWorkletNode(ctx, 'pc-player', { numberOfInputs: 0, outputChannelCount: [2] });
    player.port.onmessage = (e) => { playerStats = e.data; };
    player.connect(ctx.destination);
    ears = makeEars(player);
    await awake;
  }
  player.port.postMessage({ smooth });
}

// Side taps for the charts. They never sit between the player and the speaker.
function makeEars(node) {
  const tap = (size, smoothing) => { const a = ctx.createAnalyser(); a.fftSize = size; a.smoothingTimeConstant = smoothing; return a; };
  const quick = tap(2048, 0.35), fine = tap(8192, 0), left = tap(2048, 0), right = tap(2048, 0), split = ctx.createChannelSplitter(2);
  node.connect(quick);
  node.connect(fine);
  node.connect(split);
  split.connect(left, 0);
  split.connect(right, 1);
  const q = new Float32Array(1024), f = new Float32Array(4096), l = new Float32Array(2048), r = new Float32Array(2048);
  return {
    rate: ctx.sampleRate,
    quick: () => { quick.getFloatFrequencyData(q); return q; },
    fine: () => { fine.getFloatFrequencyData(f); return f; },
    sides: () => { left.getFloatTimeDomainData(l); right.getFloatTimeDomainData(r); return [l, r]; },
  };
}

// ---- Connection ----

const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function connect() {
  hangUp();
  const pc = new RTCPeerConnection(), me = { pc, lastHeard: performance.now(), ok: false };
  link = me;
  me.gone = (why) => {
    if (link !== me) return;
    lastProblem = why;
    hangUp();
    happen({ type: 'dropped' });
    clearTimeout(retryTimer);
    if (active()) retryTimer = setTimeout(connect, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
  };
  try {
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') me.gone('connection failed'); };
    const dc = me.dc = pc.createDataChannel('audio', { ordered: false, maxPacketLifeTime: 4000 });
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => dc.send(JSON.stringify({ t: 'hello', v: 1, secret: base64url(target.secret) }));
    dc.onclose = () => me.gone('channel closed');
    dc.onmessage = (e) => { if (link === me) hear(me, e.data); };
    await pc.setLocalDescription(await pc.createOffer());
    const ufrag = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(16).padStart(2, '0')).join('');
    const sdp = buildAnswer(target, ufrag, await icePassword(target.secret, ufrag));
    await pc.setRemoteDescription({ type: 'answer', sdp });
  } catch (e) {
    me.gone(e.message);
  }
}

function hear(me, data) {
  const now = performance.now();
  me.lastHeard = now;
  if (typeof data === 'string') {
    if (data[0] === 'p') { roundTrip += (now - parseFloat(data.slice(1)) - roundTrip) * 0.2; return; }
    const { t } = JSON.parse(data);
    if (t === 'ok') {
      me.ok = true;
      tracker ??= new Tracker();
      player.port.postMessage({ reset: true });
      happen({ type: 'ok' });
    }
    if (t === 'replaced') happen({ type: 'replaced' });
    return;
  }
  if (!tracker || !me.ok) return;
  const samples = new Int16Array(data, 4, 240);
  let sum = 0;
  for (let i = 0; i < 240; i++) sum += Math.abs(samples[i]);
  tracker.packet(new DataView(data).getUint32(0, true), now, Math.min(1, (sum / 240 / 32768) ** 0.6 * 2.1), playerStats.bufMs);
  player.port.postMessage(data, [data]);
}

function hangUp() {
  const old = link;
  link = null;
  old?.pc.close();
}

setInterval(() => {
  const now = performance.now();
  if (state === 'connecting' || state === 'retrying') happen({ type: 'tick', seconds: (now - waitingSince) / 1000 });
  if (link && now - link.lastHeard > (link.ok ? SILENT_MS : ANSWER_MS)) link.gone(link.ok ? 'went silent' : `no answer (${link.pc.iceConnectionState})`);
  if (link?.ok && link.dc.readyState === 'open') {
    link.dc.send('p' + performance.now());
    link.dc.send(JSON.stringify(report()));
  }
  if (startedAt) {
    const s = Math.floor((Date.now() - startedAt) / 1000);
    $('clock').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  if (!$('details').hidden) $('details').textContent = Object.entries(report()).map(([k, v]) => `${k}: ${v}`).join('\n');
}, 1000);

function report() {
  return {
    t: 'stats', state, smooth, delay: delay()?.map(Math.round).join(' + '), ...playerStats, roundTrip: Math.round(roundTrip * 10) / 10, longestClean: tracker?.longestClean,
    base: ctx?.baseLatency, out: ctx?.outputLatency, rate: ctx?.sampleRate, audio: ctx?.state, hidden: document.hidden, problem: lastProblem, phone: navigator.userAgent,
  };
}

// The PC and phone parts are estimates; Wi-Fi and safety are measured.
function delay() {
  if (playerStats.bufMs === undefined) return null;
  const phone = ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000;
  return [PC_MS, Math.max(1, roundTrip / 2), playerStats.bufMs, phone > 1 ? phone : 15];
}

// ---- Page ----

$('go').onclick = async () => {
  if (active() && state !== 'lost') { happen({ type: 'stop' }); return; }
  if (!window.isSecureContext || !window.AudioWorkletNode || !window.RTCPeerConnection) { $('text').textContent = 'Update your phone to listen here.'; return; }
  happen({ type: 'listen' });
  tries = 0;
  clearTimeout(retryTimer);
  try {
    await wakeSound();
  } catch (e) {
    lastProblem = 'sound: ' + e.message;
    happen({ type: 'stop' });
    return;
  }
  if (state === 'connecting') connect();
};

const slider = $('smooth');
const fill = () => slider.style.setProperty('--at', slider.value * 100 + '%');
slider.value = smooth;
fill();
slider.oninput = fill;
slider.onchange = () => { // on letting go: moving the sound for every step on the way would stutter
  smooth = +slider.value;
  store.set('smooth', smooth);
  player?.port.postMessage({ smooth });
};

async function keepScreenOn() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* low battery */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !active()) return;
  keepScreenOn();
  if (ctx?.state === 'running') return;
  ctx?.resume().catch(() => {});
  setTimeout(() => { if (active() && ctx?.state !== 'running') happen({ type: 'stop' }); }, 1000); // iPhone wants another tap
});

let taps = [];
$('title').onclick = () => {
  taps = [...taps, Date.now()].slice(-5);
  if (taps.length === 5 && taps[4] - taps[0] < 3000) { $('details').hidden = !$('details').hidden; taps = []; }
};
addEventListener('hashchange', () => location.reload());

const saved = store.get('pc') ?? '';
for (const code of [location.hash, saved]) {
  try {
    target = parseFragment(code);
    state = 'ready';
    store.set('pc', code);
    break;
  } catch (e) {
    state = e.code === 'version' ? 'oldpc' : 'nocode';
    if (state === 'oldpc') break;
  }
}
// Keep the code in the address, so a home screen icon remembers it.
if (target && !location.hash) history.replaceState(null, '', saved);
if (navigator.mediaSession && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Your PC', artist: 'Audiostream' });
show();
new Charts(() => ((state === 'playing' || state === 'retrying') && tracker && ears ? { tracker, ears, delay: delay() } : null));
