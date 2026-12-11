/* Sinkronisasi antrean (PRD §11.4). Urutan: simpan lokal dulu → kirim berurutan → server cek operation_id →
   tandai synced / conflict. Antrean tidak pernah dihapus oleh kegagalan; konflik tidak menimpa data lokal. */
import * as db from './db.js';
import { listQueue } from './repo.js';
import { adapter, NetworkError } from './remote.js';

const bus = new EventTarget();
export const on = (name, fn) => bus.addEventListener(name, fn);
export const off = (name, fn) => bus.removeEventListener(name, fn);
const emit = (name) => bus.dispatchEvent(new Event(name));

let running = false;
let timer = null;
let kickTimer = null;

/* Gambaran untuk badge status: online/offline, jumlah antrean per status. */
export async function status() {
  const q = await listQueue();
  const count = (s) => q.filter((o) => o.sync_status === s).length;
  return { online: navigator.onLine, syncing: running, pending: count('pending'), syncingOps: count('syncing'), conflict: count('conflict'), failed: count('failed'), synced: count('synced'), total: q.length };
}

async function setOp(op, patch) {
  Object.assign(op, patch);
  await db.put('queue', op);
}

async function markEntity(op, sync, extra = {}) {
  const store = { 'sale.create': 'sales', 'sale.void': null, 'expense.create': 'expenses', 'purchase.create': 'purchases', 'supplier.upsert': null }[op.operation_type];
  if (!store) return;
  const id = op.payload.id;
  await db.tx([store], async (t) => {
    const row = await t.get(store, id);
    if (row) await t.put(store, { ...row, sync, ...extra });
  });
}

/* force=true juga mencoba ulang operasi 'failed' dan 'conflict' (tombol "Coba lagi" oleh pemilik). */
export async function run({ force = false } = {}) {
  if (running) return;
  running = true;
  clearTimeout(timer);
  emit('status');
  let network = false;
  try {
    const send = adapter();
    const ops = (await listQueue()).filter((o) => o.sync_status === 'pending' || (force && (o.sync_status === 'failed' || o.sync_status === 'conflict')));
    const remote = await send;
    for (const op of ops) {
      await setOp(op, { sync_status: 'syncing' });
      emit('status');
      try {
        const res = await remote.apply(op);
        if (res.status === 'ok' || res.status === 'duplicate') {
          await setOp(op, { sync_status: 'synced', last_error: null, result: res });
          await markEntity(op, 'synced', res.server_ref ? { official_number: res.server_ref } : {});
        } else {
          await setOp(op, { sync_status: 'conflict', last_error: res.reason || 'Konflik data', result: res });
          await markEntity(op, 'conflict');
        }
      } catch (e) {
        if (e instanceof NetworkError) {
          await setOp(op, { sync_status: 'pending', retry_count: op.retry_count + 1, last_error: e.message });
          network = true;
          break;
        }
        await setOp(op, { sync_status: 'failed', retry_count: op.retry_count + 1, last_error: e.message || String(e) });
      }
    }
  } finally {
    running = false;
    emit('status');
    emit('synced');
  }
  if (network) scheduleRetry();
}

/* Retry dengan exponential backoff (maks. 60 detik) saat jaringan/kuota bermasalah. */
let backoff = 0;
function scheduleRetry() {
  backoff = Math.min(60000, backoff ? backoff * 2 : 2000);
  clearTimeout(timer);
  timer = setTimeout(() => { if (navigator.onLine) run(); else scheduleRetry(); }, backoff);
}

/* Dipanggil setelah setiap penulisan lokal; digabung agar tidak membanjiri server. */
export function kick() {
  clearTimeout(kickTimer);
  emit('status');
  kickTimer = setTimeout(() => { if (navigator.onLine) { backoff = 0; run(); } }, 300);
}

export async function init() {
  // Operasi yang tertinggal 'syncing' (aplikasi ditutup saat mengirim) dikembalikan ke pending; idempotensi mencegah ganda.
  for (const op of await listQueue()) if (op.sync_status === 'syncing') await db.put('queue', { ...op, sync_status: 'pending' });
  window.addEventListener('online', () => { emit('status'); backoff = 0; run(); });
  window.addEventListener('offline', () => emit('status'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine) run(); });
  if (navigator.onLine) run();
}
