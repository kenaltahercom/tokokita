/* "Server" tempat operasi dikirim. Dua adapter dengan antarmuka sama: apply(op) → {status, server_ref, reason}.
   - sim : server tiruan di dalam browser (store 'cloud') — mensimulasikan idempotensi, validasi stok, dan konflik.
   - http: POST ke /api/sync (proxy Cloudflare → Apps Script, lihat folder backend/).
   Kegagalan jaringan dilempar sebagai NetworkError; antrean lokal tidak pernah dihapus karenanya. */
import * as db from './db.js';
import { getMeta } from './repo.js';
import { dayKey } from './util.js';

export class NetworkError extends Error {}

const sim = {
  async apply(op) {
    if (!navigator.onLine) throw new NetworkError('Tidak ada koneksi');
    return db.tx(['cloud'], async (t) => {
      const st = (await t.get('cloud', 'state')) || { key: 'state', applied: {}, stock: {}, seq: {}, products: {} };
      const prior = st.applied[op.id];
      if (prior) return { ...prior, status: 'duplicate' };            // idempotensi: operation_id sudah pernah diproses
      const res = applyOp(st, op);
      if (res.status === 'ok') st.applied[op.id] = res;               // konflik tidak dicatat → bisa dicoba lagi setelah diperiksa
      await t.put('cloud', st);
      return res;
    });
  },
};

function applyOp(st, op) {
  const p = op.payload;
  switch (op.operation_type) {
    case 'product.upsert': {
      const isNew = !st.products[p.id];
      st.products[p.id] = { ...p };
      if (isNew) st.stock[p.id] = p.stock;                             // stok selanjutnya hanya berubah lewat operasi stok
      return { status: 'ok' };
    }
    case 'sale.create': {
      for (const l of p.items) {
        if ((st.stock[l.product_id] ?? 0) < l.qty) return { status: 'conflict', reason: `Stok server untuk ${l.name} tidak cukup (sisa ${st.stock[l.product_id] ?? 0}).` };
      }
      p.items.forEach((l) => { st.stock[l.product_id] = Math.round((st.stock[l.product_id] - l.qty) * 1000) / 1000; });
      (st.sales ||= {})[p.id] = p.items;
      const day = dayKey(p.created_at).replace(/-/g, '');
      st.seq[day] = (st.seq[day] || 0) + 1;
      return { status: 'ok', server_ref: `INV-${day}-${String(st.seq[day]).padStart(4, '0')}` };
    }
    case 'sale.void': {
      // Hanya mengembalikan stok bila penjualan aslinya memang sudah tercatat di server.
      const items = st.sales?.[p.sale_id];
      if (items) {
        items.forEach((l) => { st.stock[l.product_id] = Math.round(((st.stock[l.product_id] ?? 0) + l.qty) * 1000) / 1000; });
        delete st.sales[p.sale_id];
      }
      return { status: 'ok' };
    }
    case 'stock.adjust': {
      const next = Math.round(((st.stock[p.product_id] ?? 0) + p.delta) * 1000) / 1000;
      if (next < 0) return { status: 'conflict', reason: 'Penyesuaian akan membuat stok server negatif.' };
      st.stock[p.product_id] = next;
      return { status: 'ok' };
    }
    case 'expense.create':
    case 'supplier.upsert':
    case 'purchase.pay':
      return { status: 'ok' };
    case 'purchase.create': {
      for (const l of p.items) st.stock[l.product_id] = Math.round(((st.stock[l.product_id] ?? 0) + l.qty) * 1000) / 1000;
      const day = dayKey(p.created_at).replace(/-/g, '');
      st.pseq = st.pseq || {};
      st.pseq[day] = (st.pseq[day] || 0) + 1;
      return { status: 'ok', server_ref: `PB-${day}-${String(st.pseq[day]).padStart(4, '0')}` };
    }
    default:
      return { status: 'conflict', reason: 'Jenis operasi tidak dikenal: ' + op.operation_type };
  }
}

const http = {
  async apply(op) {
    const url = (await getMeta('remote_url')) || '/api/sync';
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tokokita' }, credentials: 'same-origin', body: JSON.stringify({ operation: op }) });
    } catch (e) { throw new NetworkError(e.message); }
    if (res.status >= 500 || res.status === 429) throw new NetworkError('Server sibuk (' + res.status + ')');
    if (res.status === 401) throw new Error('Sesi server berakhir. Keluar lalu masuk lagi, kemudian coba lagi.');   // → status failed, antrean tetap utuh
    if (!res.ok) return { status: 'conflict', reason: 'Ditolak server (' + res.status + ')' };
    return res.json();
  },
};

export async function adapter() {
  return (await getMeta('remote_mode', 'sim')) === 'http' ? http : sim;
}
