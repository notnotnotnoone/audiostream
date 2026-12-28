// Everything needed to reach the PC comes from the part of the link after "#".

const fail = (code) => { throw Object.assign(new Error(code), { code }); };

export function parseFragment(hash) {
  const text = hash.replace(/^#/, '');
  if (!text) fail('missing');
  const [, version, body] = text.match(/^(\d+)\.(.*)$/) ?? fail('bad');
  if (version !== '1') fail('version');
  let b;
  try {
    b = Uint8Array.from(atob(body.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    fail('bad');
  }
  if (b.length !== 54) fail('bad');
  return {
    ip: b.slice(0, 4).join('.'),
    port: (b[4] << 8) | b[5],
    fingerprint: Array.from(b.slice(6, 38), (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(':'),
    secret: b.slice(38),
  };
}

export async function icePassword(secret, ufrag) {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('audiostream-ice:' + ufrag));
  return Array.from(new Uint8Array(mac), (x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

// The PC's half of the handshake, built here because the PC has no way to send it to us.
export function buildAnswer({ ip, port, fingerprint }, ufrag, pwd) {
  return [
    'v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=ice-lite',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:0',
    `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${pwd}`, `a=fingerprint:sha-256 ${fingerprint}`, 'a=setup:passive',
    'a=sctp-port:5000', 'a=max-message-size:262144',
    `a=candidate:1 1 udp 2113937151 ${ip} ${port} typ host`, 'a=end-of-candidates', '',
  ].join('\r\n');
}
