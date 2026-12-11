/* Autentikasi satu akun pemilik.
   CATATAN KEAMANAN: di mode demo lokal ini kata sandi hanya membatasi akses antarmuka di perangkat ini
   (hash PBKDF2 + salt tersimpan di IndexedDB). Keamanan sesungguhnya (sesi HttpOnly, rate limit, CSRF)
   ada di backend — lihat backend/README.md. Jangan anggap ini pengganti autentikasi server. */
import { getMeta, setMeta } from './repo.js';
import { AppError } from './util.js';

const enc = new TextEncoder();
const toHex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));

async function hash(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 150000 }, key, 256);
  return toHex(bits);
}

export const hasOwner = async () => !!(await getMeta('owner'));
export const ownerName = async () => (await getMeta('owner'))?.username || '';

function checkPassword(pw) {
  if (String(pw || '').length < 8) throw new AppError('Kata sandi minimal 8 karakter.');
}

export async function createOwner(username, password) {
  username = String(username || '').trim();
  if (!username) throw new AppError('Nama pengguna wajib diisi.');
  checkPassword(password);
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  await setMeta('owner', { username, salt, hash: await hash(password, salt) });
  sessionStorage.setItem('tk.session', '1');
}

/* Pembatasan percobaan di sisi klien (hanya hambatan ringan; rate limit sungguhan di backend). */
let fails = 0, lockedUntil = 0;
export async function login(username, password) {
  if (Date.now() < lockedUntil) throw new AppError('Terlalu banyak percobaan. Coba lagi sebentar.');
  const o = await getMeta('owner');
  const ok = o && o.username.toLowerCase() === String(username || '').trim().toLowerCase() && (await hash(password || '', o.salt)) === o.hash;
  if (!ok) {
    if (++fails >= 5) { lockedUntil = Date.now() + 30000; fails = 0; }
    throw new AppError('Nama pengguna atau kata sandi salah.');
  }
  fails = 0;
  sessionStorage.setItem('tk.session', '1');
  await serverLogin(username, password);
}

/* Mode produksi: minta cookie sesi server (HttpOnly) agar /api/sync diterima. Offline tidak menghalangi masuk lokal. */
async function serverLogin(username, password) {
  if ((await getMeta('remote_mode', 'sim')) !== 'http') return;
  try {
    const base = ((await getMeta('remote_url', '')) || '/api/sync').replace(/\/sync$/, '');
    await fetch(base + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tokokita' }, credentials: 'same-origin', body: JSON.stringify({ username, password }) });
  } catch (_) { /* offline: sinkronisasi akan gagal dengan pesan sesi sampai masuk ulang saat online */ }
}

export const isLoggedIn = () => sessionStorage.getItem('tk.session') === '1';
export const logout = () => {
  sessionStorage.removeItem('tk.session');
  getMeta('remote_mode', 'sim').then((m) => { if (m === 'http') fetch('/api/login', { method: 'DELETE', credentials: 'same-origin', headers: { 'X-Requested-With': 'tokokita' } }).catch(() => {}); });
};

export async function changePassword(oldPw, newPw) {
  const o = await getMeta('owner');
  if ((await hash(oldPw || '', o.salt)) !== o.hash) throw new AppError('Kata sandi lama salah.');
  checkPassword(newPw);
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  await setMeta('owner', { ...o, salt, hash: await hash(newPw, salt) });
}
