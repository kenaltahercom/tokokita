/* Sesi pemilik: cookie bertanda tangan HMAC-SHA256 (HttpOnly, Secure, SameSite=Strict). */
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const key = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);

export async function signSession(env, ttlSec = 60 * 60 * 12) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = b64(await crypto.subtle.sign('HMAC', await key(env.SESSION_SECRET), enc.encode(String(exp))));
  return `${exp}.${sig}`;
}

export async function verifySession(request, env) {
  const m = /(?:^|;\s*)tk_session=([^;]+)/.exec(request.headers.get('Cookie') || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  const good = b64(await crypto.subtle.sign('HMAC', await key(env.SESSION_SECRET), enc.encode(exp)));
  if (good.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);   // perbandingan waktu-konstan
  return diff === 0;
}

export const cookie = (value, maxAge) => `tk_session=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
