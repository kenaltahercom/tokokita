/* POST /api/login {username, password} → set cookie sesi. Satu akun pemilik; hash PBKDF2 di env, bukan di spreadsheet.
   Env: OWNER_USER, OWNER_SALT (hex), OWNER_HASH (hex, PBKDF2-SHA256 150000 iterasi), SESSION_SECRET.
   Rate limit sederhana per IP memakai KV opsional (binding RATE); tanpa KV, andalkan Cloudflare Rate Limiting Rules. */
import { signSession, cookie } from './_session.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function pbkdf2(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g), (h) => parseInt(h, 16));
  const k = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 150000 }, k, 256));
}

export async function onRequestPost({ request, env }) {
  if (!env.OWNER_USER || !env.OWNER_SALT || !env.OWNER_HASH || !env.SESSION_SECRET) return json({ error: 'Backend belum dikonfigurasi' }, 500);
  if (request.headers.get('X-Requested-With') !== 'tokokita') return json({ error: 'forbidden' }, 403);
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.RATE) {
    const k = 'login:' + ip, n = Number(await env.RATE.get(k)) || 0;
    if (n >= 8) return json({ error: 'Terlalu banyak percobaan. Coba lagi nanti.' }, 429);
    await env.RATE.put(k, String(n + 1), { expirationTtl: 600 });
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const ok = String(body.username || '').trim().toLowerCase() === env.OWNER_USER.toLowerCase() && (await pbkdf2(String(body.password || ''), env.OWNER_SALT)) === env.OWNER_HASH;
  if (!ok) return json({ error: 'Nama pengguna atau kata sandi salah.' }, 401);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie(await signSession(env), 43200) });
}

export async function onRequestDelete() {
  return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
}
