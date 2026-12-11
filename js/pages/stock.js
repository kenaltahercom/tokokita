/* Stok: ringkasan per produk, riwayat mutasi (ledger), penyesuaian & stok opname. Tidak ada perubahan stok tanpa mutasi. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, $$, esc, num, fmtDateTime, toast, openDialog, emptyState, confirmDialog } from '../util.js';

const TYPE = { initial: 'Stok awal', sale: 'Penjualan', sale_void: 'Pembatalan penjualan', adjustment: 'Penyesuaian', opname: 'Stok opname' };
const PAGE = 20;

export async function mount(root, ctx) {
  let tab = ctx.params.get('tab') === 'riwayat' ? 'riwayat' : 'ringkasan';
  let products = await repo.listProducts();
  let moves = await repo.listMovements();
  let q = '', pf = '', page = 1;
  const name = (id) => products.find((p) => p.id === id)?.name || '(produk dihapus)';

  root.innerHTML = `
    <div class="page-head"><div><h1>Stok</h1><p>Setiap perubahan stok tercatat sebagai mutasi dengan referensi.</p></div>
      <div class="page-actions"><button class="btn btn-primary" id="adj">${icon('plus')}Penyesuaian stok</button></div></div>
    <div class="tabs" role="tablist"><button role="tab" data-tab="ringkasan">Ringkasan</button><button role="tab" data-tab="riwayat">Riwayat mutasi</button></div>
    <div id="body"></div>`;

  function paintTabs() { $$('[data-tab]', root).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab))); }

  function ringkasan() {
    const term = q.trim().toLowerCase();
    const rows = products.filter((p) => !term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term))
      .sort((a, b) => ['habis', 'menipis', 'aman'].indexOf(repo.stockStatus(a)) - ['habis', 'menipis', 'aman'].indexOf(repo.stockStatus(b)) || a.name.localeCompare(b.name, 'id'));
    $('#body', root).innerHTML = `<div class="toolbar"><div class="grow">${icon('search')}<input class="input" id="q" type="search" placeholder="Cari produk" value="${esc(q)}" aria-label="Cari produk"></div></div>
      <div class="card">${rows.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Produk</th><th class="r">Stok</th><th class="r">Minimum</th><th>Status</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
      ${rows.map((p) => { const s = repo.stockStatus(p); return `<tr><td><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.sku)}</div></td><td class="r num"><b>${num(p.stock)}</b> ${esc(p.unit)}</td><td class="r num">${num(p.min_stock)}</td>
        <td>${s === 'habis' ? `<span class="badge b-bad">${icon('package-x')}Habis</span>` : s === 'menipis' ? `<span class="badge b-warn">${icon('triangle-alert')}Menipis</span>` : `<span class="badge b-ok">${icon('circle-check')}Aman</span>`}</td>
        <td class="r"><button class="btn btn-ghost btn-sm" data-adj="${p.id}">Sesuaikan</button></td></tr>`; }).join('')}</tbody></table></div>`
      : emptyState({ img: 'empty-search', title: 'Produk tidak ditemukan', text: 'Ubah kata kunci pencarian.' })}</div>`;
    $('#q', root).addEventListener('input', (e) => { q = e.target.value; const pos = e.target.selectionStart; ringkasan(); const i = $('#q', root); i.focus(); i.setSelectionRange(pos, pos); });
  }

  function riwayat() {
    const rows = moves.filter((m) => !pf || m.product_id === pf);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(page, pages);
    const slice = rows.slice((page - 1) * PAGE, page * PAGE);
    $('#body', root).innerHTML = `<div class="toolbar"><select class="input" id="pf" aria-label="Filter produk" style="width:auto;max-width:100%"><option value="">Semua produk</option>${products.map((p) => `<option value="${p.id}" ${p.id === pf ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="card">${rows.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Waktu</th><th>Produk</th><th>Jenis</th><th class="r">Jumlah</th><th class="r">Sebelum → Sesudah</th><th>Referensi / catatan</th></tr></thead><tbody>
        ${slice.map((m) => `<tr><td>${fmtDateTime(m.created_at)}</td><td class="name">${esc(name(m.product_id))}</td><td><span class="badge b-mute">${TYPE[m.type] || m.type}</span></td>
          <td class="r num"><b class="${m.qty < 0 ? 'trend-down' : 'trend-up'}">${m.qty > 0 ? '+' : ''}${num(m.qty)}</b></td><td class="r num">${num(m.before)} → ${num(m.after)}</td><td>${esc(m.note || m.reference_type)}</td></tr>`).join('')}</tbody></table></div>
        <div class="pager"><span>${rows.length} mutasi · halaman ${page}/${pages}</span><span><button class="btn btn-ghost btn-sm" data-pg="-1" ${page <= 1 ? 'disabled' : ''}>Sebelumnya</button> <button class="btn btn-ghost btn-sm" data-pg="1" ${page >= pages ? 'disabled' : ''}>Berikutnya</button></span></div>`
      : emptyState({ img: 'empty-transactions', title: 'Belum ada mutasi', text: 'Mutasi muncul saat ada penjualan atau penyesuaian stok.' })}</div>`;
    $('#pf', root).addEventListener('change', (e) => { pf = e.target.value; page = 1; riwayat(); });
  }

  const paint = () => { paintTabs(); tab === 'ringkasan' ? ringkasan() : riwayat(); };

  function adjust(productId) {
    const dlg = openDialog(`<form class="dlg-body" novalidate>
      <div class="dlg-head"><h2 class="dlg-title">Penyesuaian stok</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div class="field"><label for="a-p">Produk</label><select class="input" id="a-p">${products.map((p) => `<option value="${p.id}" ${p.id === productId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select><span class="field-hint" id="a-cur"></span></div>
      <div class="field"><label for="a-m">Jenis</label><select class="input" id="a-m"><option value="add">Tambah stok</option><option value="sub">Kurangi stok (rusak, hilang, dll.)</option><option value="count">Stok opname — hasil hitung fisik</option></select></div>
      <div class="field"><label for="a-q" id="a-ql">Jumlah</label><input class="input num" id="a-q" inputmode="decimal" autocomplete="off"></div>
      <div class="field"><label for="a-n">Alasan / catatan (wajib)</label><input class="input" id="a-n" maxlength="120" placeholder="Contoh: barang rusak, selisih hitung"></div>
      <div class="form-error" id="aerr" role="alert" hidden></div>
      <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan penyesuaian</button></div></form>`, { cls: 'dlg-sm', label: 'Penyesuaian stok' });
    const cur = () => products.find((p) => p.id === $('#a-p', dlg).value);
    const hint = () => { $('#a-cur', dlg).textContent = `Stok saat ini: ${num(cur().stock)} ${cur().unit}`; $('#a-ql', dlg).textContent = $('#a-m', dlg).value === 'count' ? `Hasil hitung fisik (${cur().unit})` : `Jumlah (${cur().unit})`; };
    $('#a-p', dlg).addEventListener('change', hint); $('#a-m', dlg).addEventListener('change', hint); hint();
    $('#a-q', dlg).focus();
    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = cur(), mode = $('#a-m', dlg).value, qty = Number(String($('#a-q', dlg).value).replace(',', '.'));
      const after = mode === 'add' ? p.stock + qty : mode === 'sub' ? p.stock - qty : qty;
      const err = $('#aerr', dlg);
      if (!isFinite(after) || $('#a-q', dlg).value.trim() === '') { err.textContent = 'Isi jumlah yang valid.'; err.hidden = false; return; }
      const ok = await confirmDialog({ title: 'Ubah stok?', body: `Stok <b>${esc(p.name)}</b> akan berubah dari <b>${num(p.stock)}</b> menjadi <b>${num(after)}</b> ${esc(p.unit)}. Perubahan tercatat sebagai mutasi dan tidak bisa dihapus (hanya dikoreksi dengan penyesuaian lain).`, confirmLabel: 'Ya, ubah stok' });
      if (!ok) return;
      try {
        await repo.adjustStock({ product_id: p.id, mode, qty, note: $('#a-n', dlg).value });
        dlg.close();
        products = await repo.listProducts(); moves = await repo.listMovements(); paint(); sync.kick();
        toast('Stok diperbarui. Tersimpan di perangkat.');
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  }

  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; page = 1; paint(); return; }
    const a = e.target.closest('[data-adj]');
    if (a) return adjust(a.dataset.adj);
    const pg = e.target.closest('[data-pg]');
    if (pg) { page += Number(pg.dataset.pg); riwayat(); }
  });
  $('#adj', root).addEventListener('click', () => adjust());
  paint();
}
