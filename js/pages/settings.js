/* Pengaturan: profil toko, nota, akun kas, sinkronisasi/konflik, data & backup, kata sandi. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import * as auth from '../auth.js';
import * as db from '../db.js';
import { clearAll, seedDemo, seedEmpty } from '../seed.js';
import { receiptHTML } from '../receipt.js';
import { icon } from '../icons.js';
import { $, $$, esc, rupiah, fmtDateTime, toast, confirmDialog, downloadFile } from '../util.js';

const TABS = [['toko', 'Toko'], ['nota', 'Nota'], ['akun', 'Akun kas'], ['sync', 'Sinkronisasi'], ['data', 'Data & backup'], ['akses', 'Kata sandi']];
const OP_LABEL = { 'sale.create': 'Penjualan', 'sale.void': 'Pembatalan penjualan', 'stock.adjust': 'Penyesuaian stok', 'expense.create': 'Pengeluaran', 'purchase.create': 'Pembelian', 'purchase.pay': 'Pembayaran utang', 'supplier.upsert': 'Pemasok', 'product.upsert': 'Produk' };
const ST_LABEL = { pending: ['b-info', 'clock', 'Menunggu'], syncing: ['b-info', 'refresh-cw', 'Menyinkronkan'], synced: ['b-ok', 'circle-check', 'Tersinkron'], conflict: ['b-bad', 'triangle-alert', 'Konflik'], failed: ['b-bad', 'circle-alert', 'Gagal'] };

export async function mount(root, ctx) {
  let tab = TABS.some(([id]) => id === ctx.params.get('tab')) ? ctx.params.get('tab') : 'toko';
  let s = await repo.getSettings();
  const body = () => $('#body', root);

  root.innerHTML = `
    <div class="page-head"><div><h1>Pengaturan</h1><p>Profil toko, nota, sinkronisasi, dan data.</p></div></div>
    <div class="tabs" role="tablist" aria-label="Kelompok pengaturan">${TABS.map(([id, l]) => `<button role="tab" data-tab="${id}">${l}</button>`).join('')}</div>
    <div id="body"></div>`;

  const errBox = '<div class="form-error" id="ferr" role="alert" hidden></div>';
  const showErr = (m) => { const e = $('#ferr', root); if (e) { e.textContent = m; e.hidden = false; } };
  const saved = async (patch) => { s = await repo.saveSettings(patch); await ctx.refreshShell(); toast('Pengaturan disimpan.'); };

  /* ---------- tab ---------- */
  const views = {
    toko() {
      body().innerHTML = `<form class="card card-pad stack" id="f" novalidate style="max-width:640px">
        <div class="form-grid">
          <div class="field span-2"><label for="st-name">Nama toko</label><input class="input" id="st-name" required maxlength="60" value="${esc(s.storeName)}"></div>
          <div class="field span-2"><label for="st-addr">Alamat</label><input class="input" id="st-addr" maxlength="120" value="${esc(s.address)}"></div>
          <div class="field"><label for="st-phone">Telepon</label><input class="input" id="st-phone" inputmode="tel" maxlength="20" value="${esc(s.phone)}"></div>
          <div class="field"><label for="st-hours">Jam operasional</label><input class="input" id="st-hours" maxlength="40" value="${esc(s.hours)}"></div>
          <div class="field"><label for="st-min">Stok minimum bawaan</label><input class="input num" id="st-min" inputmode="decimal" value="${s.defaultMinStock}"><span class="field-hint">Dipakai sebagai isian awal produk baru.</span></div>
        </div>${errBox}
        <div><button class="btn btn-primary" type="submit">Simpan</button></div></form>`;
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = $('#st-name', root).value.trim();
        if (!name) return showErr('Nama toko wajib diisi.');
        const min = Number($('#st-min', root).value.replace(',', '.'));
        if (!(min >= 0)) return showErr('Stok minimum harus berupa angka 0 atau lebih.');
        await saved({ storeName: name, address: $('#st-addr', root).value.trim(), phone: $('#st-phone', root).value.trim(), hours: $('#st-hours', root).value.trim(), defaultMinStock: min });
      });
    },

    nota() {
      const sample = { number: 'TK-20260101-0001', created_at: new Date().toISOString(), customer_name: '', sync: 'pending', status: 'completed', subtotal: 21500, discount: 0, total: 21500, change: 3500, payments: [{ method: 'cash', amount: 25000 }], items: [{ name: 'Contoh barang', qty: 2, unit: 'pcs', price: 8500, discount: 0 }, { name: 'Barang lain', qty: 1, unit: 'pcs', price: 4500, discount: 0 }] };
      body().innerHTML = `<div class="grid-2"><form class="card card-pad stack" id="f" novalidate>
        <div class="field"><label for="n-prefix">Awalan nomor nota</label><input class="input" id="n-prefix" maxlength="6" value="${esc(s.receiptPrefix)}"><span class="field-hint">Maksimal 6 huruf/angka. Berlaku untuk nota baru.</span></div>
        <div class="field"><label for="n-paper">Lebar kertas</label><select class="input" id="n-paper"><option value="58" ${s.paper === '58' ? 'selected' : ''}>58 mm</option><option value="80" ${s.paper === '80' ? 'selected' : ''}>80 mm</option></select></div>
        <div class="field"><label for="n-foot">Pesan kaki nota</label><input class="input" id="n-foot" maxlength="80" value="${esc(s.receiptFooter)}"></div>${errBox}
        <div><button class="btn btn-primary" type="submit">Simpan</button></div></form>
        <div class="card card-pad"><div class="lbl" style="margin-bottom:10px">Pratinjau nota</div><div id="prev" class="paper-${s.paper}" style="background:#fff;border:1px dashed var(--line);padding:12px;margin:0 auto;max-width:${s.paper === '80' ? 320 : 240}px;font-family:monospace;font-size:12px"></div></div></div>`;
      const paint = () => { $('#prev', root).innerHTML = receiptHTML(sample, { ...s, storeName: $('#st-name', root)?.value || s.storeName, receiptFooter: $('#n-foot', root).value }); };
      paint();
      $('#n-foot', root).addEventListener('input', paint);
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        await saved({ receiptPrefix: $('#n-prefix', root).value, paper: $('#n-paper', root).value, receiptFooter: $('#n-foot', root).value.trim() });
        paint();
      });
    },

    async akun() {
      const accs = await repo.listAccounts();
      body().innerHTML = `<div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Akun</th><th>Jenis</th><th class="r">Saldo pembuka</th><th class="r">Saldo saat ini</th></tr></thead><tbody>
        ${accs.map((a) => `<tr><td><b>${esc(a.name)}</b></td><td>${{ cash: 'Tunai', bank: 'Bank', qris: 'QRIS' }[a.type] || a.type}</td><td class="r num">${rupiah(a.opening_balance)}</td><td class="r num"><b>${rupiah(a.balance)}</b></td></tr>`).join('')}</tbody></table></div></div>
        <p class="muted" style="margin-top:12px">Saldo dihitung dari saldo pembuka dan mutasi kas (penjualan, pengeluaran, pembatalan). Metode pembayaran kasir: Tunai, Transfer, dan QRIS manual.</p>`;
    },

    async sync() {
      const [q, mode, url] = [await repo.listQueue(), await repo.getMeta('remote_mode', 'sim'), await repo.getMeta('remote_url', '')];
      const st = await sync.status();
      const open = q.filter((o) => o.sync_status !== 'synced');
      const issues = q.filter((o) => o.sync_status === 'conflict' || o.sync_status === 'failed');
      body().innerHTML = `<div class="stack">
        ${issues.length ? `<div class="callout bad">${icon('triangle-alert')}<div><b>${issues.length} operasi perlu diperiksa.</b> Data lokal tetap tersimpan dan tidak ditimpa. Perbaiki penyebabnya (misalnya stok), lalu coba lagi.</div></div>`
          : st.online ? `<div class="callout">${icon('circle-check')}<div>${open.length ? `${open.length} operasi menunggu sinkronisasi.` : 'Semua data tersinkron.'}</div></div>`
          : `<div class="callout warn">${icon('wifi-off')}<div><b>Offline — data lokal.</b> Operasi tersimpan di perangkat dan dikirim saat koneksi pulih.</div></div>`}
        <div class="card"><div class="card-head"><h2>Antrean sinkronisasi</h2><button class="btn btn-ghost btn-sm" id="retry" ${st.online ? '' : 'disabled'}>${icon('refresh-cw', 'ico-sm')}${issues.length ? 'Coba lagi' : 'Sinkronkan sekarang'}</button></div>
          ${q.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Waktu</th><th>Operasi</th><th>Status</th><th>Keterangan</th></tr></thead><tbody>
          ${[...q].reverse().slice(0, 30).map((o) => { const [c, ic, l] = ST_LABEL[o.sync_status]; return `<tr><td>${fmtDateTime(o.created_at)}</td><td>${OP_LABEL[o.operation_type] || esc(o.operation_type)}<div class="sub">${esc(o.payload.number || o.payload.category || o.payload.name || '')}</div></td><td><span class="badge ${c}">${icon(ic)}${l}</span></td><td>${esc(o.last_error || (o.result?.server_ref ? 'Nomor resmi ' + o.result.server_ref : '—'))}${o.retry_count ? `<div class="sub">${o.retry_count}× dicoba</div>` : ''}</td></tr>`; }).join('')}</tbody></table></div>`
          : '<div class="card-pad muted">Belum ada operasi.</div>'}</div>
        <form class="card card-pad stack" id="rf" style="max-width:640px" novalidate>
          <h2 style="margin:0">Tujuan sinkronisasi</h2>
          <div class="field"><label for="r-mode">Mode</label><select class="input" id="r-mode"><option value="sim" ${mode === 'sim' ? 'selected' : ''}>Demo — server tiruan di perangkat ini</option><option value="http" ${mode === 'http' ? 'selected' : ''}>Produksi — Google Sheets lewat /api/sync</option></select></div>
          <div class="field" id="r-url-f" ${mode === 'http' ? '' : 'hidden'}><label for="r-url">Alamat endpoint</label><input class="input" id="r-url" placeholder="/api/sync" value="${esc(url)}"><span class="field-hint">Kosongkan untuk memakai /api/sync pada domain yang sama.</span></div>
          <p class="muted" style="margin:0">Mode demo tidak menulis ke Google Sheets. Untuk mode produksi, mulai dari toko kosong dan tambahkan produk lewat aplikasi (data contoh tidak ada di server). Panduan backend ada di README.</p>${errBox}
          <div><button class="btn btn-primary" type="submit">Simpan</button></div></form></div>`;
      $('#retry', root).addEventListener('click', async () => { await sync.run({ force: true }); toast('Sinkronisasi dijalankan.'); views.sync(); });
      $('#r-mode', root).addEventListener('change', (e) => { $('#r-url-f', root).hidden = e.target.value !== 'http'; });
      $('#rf', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const u = $('#r-url', root).value.trim();
        if (u && !/^(\/|https:\/\/)/.test(u)) return showErr('Alamat harus diawali / atau https://');
        await repo.setMeta('remote_mode', $('#r-mode', root).value);
        await repo.setMeta('remote_url', u);
        toast('Tujuan sinkronisasi disimpan.');
        sync.kick();
      });
    },

    async data() {
      const pend = await repo.pendingCount();
      body().innerHTML = `<div class="stack" style="max-width:720px">
        <div class="card card-pad stack"><h2 style="margin:0">Backup lokal</h2>
          <p class="muted" style="margin:0">Unduh salinan seluruh data di perangkat ini (JSON). Kata sandi tidak ikut diekspor. Backup server ke Google Drive dijalankan oleh backend.</p>
          <div><button class="btn btn-ghost" id="bk">${icon('download')}Unduh backup JSON</button></div></div>
        <div class="card card-pad stack"><h2 style="margin:0">Mulai ulang data</h2>
          <p class="muted" style="margin:0">${pend ? `<b>${pend} operasi belum tersinkron akan dipertahankan</b> (PRD: antrean pending tidak boleh dihapus). ` : ''}Profil toko dan akun pemilik tidak ikut terhapus.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn btn-ghost" id="demo">Isi data contoh</button><button class="btn btn-danger" id="wipe">Kosongkan semua data</button></div></div></div>`;
      $('#bk', root).addEventListener('click', async () => {
        const dump = { app: 'TokoKita', version: 1, exported_at: new Date().toISOString(), stores: {} };
        for (const name of db.ALL_STORES) {
          let rows = await db.all(name);
          if (name === 'meta') rows = rows.filter((r) => r.key !== 'owner');
          dump.stores[name] = rows;
        }
        downloadFile(`tokokita-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(dump), 'application/json');
        toast('Backup diunduh.');
      });
      const reset = async (fill) => {
        const keep = new Set(['owner', 'settings', 'device_id', 'remote_mode', 'remote_url']);
        const metaKeep = (await db.all('meta')).filter((r) => keep.has(r.key));
        await clearAll({ keepQueue: true });
        for (const r of metaKeep) await db.put('meta', r);
        if (fill) await seedDemo(await repo.getSettings()); else await seedEmpty();
      };
      $('#wipe', root).addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Kosongkan semua data?', body: 'Produk, penjualan, stok, dan pengeluaran di perangkat ini akan dihapus. Tindakan ini tidak dapat dibatalkan.', confirmLabel: 'Kosongkan', danger: true }))) return;
        await reset(false); toast('Data dikosongkan.'); views.data();
      });
      $('#demo', root).addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Ganti dengan data contoh?', body: 'Data saat ini akan diganti data contoh toko sembako untuk mencoba aplikasi.', confirmLabel: 'Ganti', danger: true }))) return;
        await reset(true); toast('Data contoh dimuat.'); views.data();
      });
    },

    akses() {
      body().innerHTML = `<form class="card card-pad stack" id="f" novalidate style="max-width:480px">
        <div class="field"><label for="p-old">Kata sandi lama</label><input class="input" type="password" id="p-old" autocomplete="current-password"></div>
        <div class="field"><label for="p-new">Kata sandi baru</label><input class="input" type="password" id="p-new" autocomplete="new-password"><span class="field-hint">Minimal 8 karakter.</span></div>${errBox}
        <div><button class="btn btn-primary" type="submit">Ubah kata sandi</button></div></form>`;
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await auth.changePassword($('#p-old', root).value, $('#p-new', root).value); toast('Kata sandi diubah.'); e.target.reset(); $('#ferr', root).hidden = true; }
        catch (ex) { showErr(ex.message || String(ex)); }
      });
    },
  };

  function show(t) {
    tab = t;
    $$('[data-tab]', root).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    return views[t]();
  }
  $$('[data-tab]', root).forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  // Antrean disegarkan saat sinkron selesai, kecuali pengguna sedang mengetik di formulir.
  const rerender = () => { if (tab === 'sync' && !body().contains(document.activeElement)) views.sync(); };
  sync.on('synced', rerender);
  await show(tab);
  return () => sync.off('synced', rerender);
}
