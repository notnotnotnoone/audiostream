// Swaps notes with the other side through the server, sealed so the server cannot read or change them.
const enc = new TextEncoder(), dec = new TextDecoder();

export function toText(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const toBytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const newKey = () => toText(crypto.getRandomValues(new Uint8Array(16)));
export const readKey = (hash) => /^#2\.([\w-]{22})$/.exec(hash)?.[1] ?? null;

export class Mailbox {
  static async open(key, fetch = (...a) => globalThis.fetch(...a)) {
    const base = await crypto.subtle.importKey('raw', toBytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const derive = async (what) => new Uint8Array(await crypto.subtle.sign('HMAC', base, enc.encode('audiostream-' + what))).slice(0, 16);
    const box = new Mailbox();
    box.fetch = fetch;
    box.id = toText(await derive('id'));
    box.lock = await crypto.subtle.importKey('raw', await derive('lock'), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return box;
  }

  url(who) { return `/api/note?id=${this.id}&who=${who}`; }

  async leave(who, note) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(who) }, this.lock, enc.encode(JSON.stringify(note))));
    const r = await this.fetch(this.url(who), { method: 'POST', body: toText([...iv, ...sealed]) });
    if (!r.ok) throw new Error('note not kept: ' + r.status);
  }

  // The note the given side left, or null if there is none we can trust.
  async read(who) {
    const r = await this.fetch(this.url(who), { cache: 'no-store' });
    if (r.status !== 200) return null;
    try {
      const all = toBytes(await r.text());
      return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: enc.encode(who) }, this.lock, all.slice(12))));
    } catch {
      return null;
    }
  }
}

export const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }];

// Resolves when the browser has listed the ways to reach it, or after a moment if one is slow.
export function gathered(pc, wait = 1500) {
  return new Promise((done) => {
    if (pc.iceGatheringState === 'complete') { done(); return; }
    setTimeout(done, wait);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
  });
}
