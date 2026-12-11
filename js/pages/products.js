/* Produk & kategori: cari, filter, tambah/edit/arsip, ekspor CSV. Stok awal hanya saat produk baru; setelahnya lewat menu Stok. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, $$, esc, rupiah, num, toast, openDialog, emptyState, csvEscape, downloadFile, confirmDialog } from '../util.js';

const PAGE = 15;
const UNITS = ['pcs', 'kg', 'liter', 'botol', 'bungkus', 'kotak', 'pak', 'dus', 'karung'];
const initials = (n) => n.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const stockBadge = (p) => {
  const st = repo.stockStatus(p);
  return st === 'habis' ? `<span class="badge b-bad">${icon('package-x')}Habis</span>` : st === 'menipis' ? `<span class="badge b-warn">${icon('triangle-alert')}Menipis</span>` : `<span class="badge b-ok">${icon('circle-check')}Aman</span>`;
};
const stockBar = (p) => {
  if (!(p.min_stock > 0)) return '';                                   // indikator hanya bila batas minimum diatur
  const pct = Math.max(0, Math.min(100, (p.stock / (p.min_stock * 3)) * 100));
  return `<div class="stockbar ${repo.stockStatus(p)}" aria-hidden="true"><i style="width:${pct}%"></i></div>`;
};

export async function mount(root, ctx) {
  let all = await repo.listProducts({ archived: true });
  let cats = await repo.listCategories();
  const catName = (id) => cats.find((c) => c.id === id)?.name || '—';
  let q = ctx.params.get('q') || '', cat = '', st = '', showArchived = false, page = 1;

  root.innerHTML = `
    <div class="page-head"><div><h1>Barang</h1><p>Kelola produk, harga, dan kategori.</p></div>
      <div class="page-actions"><button class="btn btn-ghost" id="cats">${icon('boxes')}Kategori</button><button class="btn btn-ghost" id="export">${icon('download')}Ekspor CSV</button><button class="btn btn-primary" id="add">${icon('plus')}Tambah produk</button></div></div>
    <div class="toolbar">
      <div class="grow">${icon('search')}<input class="input" id="q" type="search" placeholder="Cari nama, SKU, atau barcode" aria-label="Cari produk" value="${esc(q)}"></div>
      <select class="input" id="cat" aria-label="Filter kategori" style="width:auto"><option value="">Semua kategori</option></select>
      <select class="input" id="st" aria-label="Filter status stok" style="width:auto"><option value="">Semua stok</option><option value="aman">Aman</option><option value="menipis">Menipis</option><option value="habis">Habis</option></select>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="arch" style="width:18px;height:18px"> Tampilkan arsip</label>
    </div>
    <div class="card"><div id="list"></div></div>`;

  const fillCats = () => { $('#cat', root).innerHTML = '<option value="">Semua kategori</option>' + cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join(''); $('#cat', root).value = cat; };

  function filtered() {
    const term = q.trim().toLowerCase();
    return all.filter((p) => (showArchived || p.status === 'active') && (!cat || p.category_id === cat) && (!st || repo.stockStatus(p) === st)
      && (!term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term) || p.barcode.includes(term)));
  }

  function render() {
    const rows = filtered();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(page, pages);
    const slice = rows.slice((page - 1) * PAGE, page * PAGE);
    const el = $('#list', root);
    if (!all.length) {
      el.innerHTML = emptyState({ img: 'empty-products', title: 'Belum ada produk', text: 'Tambahkan produk pertama Anda untuk mulai berjualan.', action: `<button class="btn btn-primary" id="add2">${icon('plus')}Tambah produk</button>` });
      $('#add2', root)?.addEventListener('click', () => form());
      return;
    }
    if (!rows.length) { el.innerHTML = emptyState({ img: 'empty-search', title: 'Produk tidak ditemukan', text: 'Ubah kata kunci atau filter pencarian.' }); return; }
    const status = (p) => (p.status === 'archived' ? '<span class="badge b-mute">Diarsipkan</span>' : stockBadge(p));
    el.innerHTML = `
      <div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Produk</th><th>Kategori</th><th class="r">Harga modal</th><th class="r">Harga jual</th><th>Stok</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
        ${slice.map((p) => `<tr data-id="${p.id}"><td><div class="cell-prod"><div class="thumb" aria-hidden="true">${esc(initials(p.name))}</div><div><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.sku || '—')}${p.barcode ? ' · ' + esc(p.barcode) : ''}</div></div></div></td>
          <td>${esc(catName(p.category_id))}</td><td class="r num">${rupiah(p.cost)}</td><td class="r num"><b>${rupiah(p.price)}</b></td>
          <td><div class="num"><b>${num(p.stock)}</b> ${esc(p.unit)}</div>${stockBar(p)}<div style="margin-top:4px">${status(p)}</div></td>
          <td class="r"><button class="icon-btn" data-edit="${p.id}" aria-label="Ubah ${esc(p.name)}">${icon('pencil')}</button></td></tr>`).join('')}</tbody></table>
        <div class="row-cards">${slice.map((p) => `<div class="rc-item"><div class="rc-top"><div class="cell-prod"><div class="thumb" aria-hidden="true">${esc(initials(p.name))}</div><div><div class="name">${esc(p.name)}</div><div class="sub">${esc(p.sku || '—')} · ${esc(catName(p.category_id))}</div></div></div>${status(p)}</div>
          <div class="rc-top"><span class="num"><b>${rupiah(p.price)}</b> <span class="muted">modal ${rupiah(p.cost)}</span></span><span class="num">Stok <b>${num(p.stock)}</b> ${esc(p.unit)}</span></div>${stockBar(p)}
          <div class="rc-actions"><button class="btn btn-ghost btn-sm" data-edit="${p.id}">${icon('pencil', 'ico-sm')}Ubah</button></div></div>`).join('')}</div></div>
      <div class="pager"><span>${rows.length} produk · halaman ${page}/${pages}</span><span><button class="btn btn-ghost btn-sm" data-pg="-1" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left', 'ico-sm')}Sebelumnya</button> <button class="btn btn-ghost btn-sm" data-pg="1" ${page >= pages ? 'disabled' : ''}>Berikutnya${icon('chevron-right', 'ico-sm')}</button></span></div>`;
  }

  /* ---------- form produk ---------- */
  function form(p) {
    const isNew = !p;
    p = p || { name: '', sku: '', barcode: '', category_id: cats[0]?.id || '', unit: 'pcs', cost: '', price: '', min_stock: 5, stock: 0, status: 'active' };
    const dlg = openDialog(`
      <form class="dlg-body" novalidate>
        <div class="dlg-head"><h2 class="dlg-title">${isNew ? 'Tambah produk' : 'Ubah produk'}</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
        <div class="form-grid">
          <div class="field span-2"><label for="f-name">Nama produk</label><input class="input" id="f-name" required maxlength="80" value="${esc(p.name)}"></div>
          <div class="field"><label for="f-sku">SKU</label><input class="input" id="f-sku" maxlength="30" value="${esc(p.sku)}"></div>
          <div class="field"><label for="f-bc">Barcode</label><input class="input" id="f-bc" inputmode="numeric" maxlength="30" value="${esc(p.barcode)}"></div>
          <div class="field"><label for="f-cat">Kategori</label><select class="input" id="f-cat">${cats.map((c) => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="">Tanpa kategori</option></select></div>
          <div class="field"><label for="f-unit">Satuan</label><input class="input" id="f-unit" list="units" maxlength="12" value="${esc(p.unit)}"><datalist id="units">${UNITS.map((u) => `<option value="${u}">`).join('')}</datalist></div>
          <div class="field"><label for="f-cost">Harga modal</label><div class="prefix"><span>Rp</span><input class="input num" id="f-cost" inputmode="numeric" value="${p.cost}"></div></div>
          <div class="field"><label for="f-price">Harga jual</label><div class="prefix"><span>Rp</span><input class="input num" id="f-price" inputmode="numeric" value="${p.price}"></div></div>
          <div class="field"><label for="f-min">Stok minimum</label><input class="input num" id="f-min" inputmode="decimal" value="${p.min_stock}"></div>
          ${isNew ? `<div class="field"><label for="f-stock">Stok awal</label><input class="input num" id="f-stock" inputmode="decimal" value="${p.stock}"></div>`
            : `<div class="field"><span class="lbl">Stok saat ini</span><div class="input" style="background:#F3F6F5">${num(p.stock)} ${esc(p.unit)}</div><span class="field-hint">Ubah stok lewat menu Stok agar tercatat sebagai mutasi.</span></div>`}
          ${isNew ? '' : `<div class="field span-2"><label style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="f-arch" style="width:18px;height:18px" ${p.status === 'archived' ? 'checked' : ''}> Arsipkan produk (tidak muncul di Kasir; riwayat tetap ada)</label></div>`}
        </div>
        <div class="form-error" id="ferr" role="alert" hidden></div>
        <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div>
      </form>`, { cls: 'dlg-lg', label: isNew ? 'Tambah produk' : 'Ubah produk' });
    $('#f-name', dlg).focus();
    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', dlg);
      btn.classList.add('is-loading'); btn.disabled = true;
      const num2 = (id) => Number(String($(id, dlg).value).replace(',', '.').replace(/[^\d.-]/g, ''));
      try {
        await repo.saveProduct({
          id: p.id, name: $('#f-name', dlg).value, sku: $('#f-sku', dlg).value, barcode: $('#f-bc', dlg).value, category_id: $('#f-cat', dlg).value,
          unit: $('#f-unit', dlg).value, cost: num2('#f-cost'), price: num2('#f-price'), min_stock: num2('#f-min'),
          stock: isNew ? num2('#f-stock') : undefined, status: $('#f-arch', dlg)?.checked ? 'archived' : 'active',
        }, { isNew });
        dlg.close();
        all = await repo.listProducts({ archived: true });
        render();
        sync.kick();
        toast(isNew ? 'Produk ditambahkan. Tersimpan di perangkat.' : 'Perubahan disimpan. Tersimpan di perangkat.');
      } catch (ex) {
        const err = $('#ferr', dlg);
        err.textContent = ex.message || String(ex);
        err.hidden = false;
        btn.classList.remove('is-loading'); btn.disabled = false;
      }
    });
  }

  /* ---------- kategori ---------- */
  function manageCats() {
    const dlg = openDialog(`<div class="dlg-body"><div class="dlg-head"><h2 class="dlg-title">Kategori</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <ul class="mini-list" id="clist" style="padding:0"></ul>
      <form id="cf" class="toolbar" style="margin:0" novalidate><div class="grow" style="min-width:0"><input class="input" id="cname" placeholder="Nama kategori baru" aria-label="Nama kategori baru" maxlength="40" style="padding-left:12px"></div><button class="btn btn-primary" type="submit">${icon('plus')}Tambah</button></form>
      <div class="form-error" id="cerr" role="alert" hidden></div></div>`, { cls: 'dlg-sm', label: 'Kategori' });
    const paint = () => {
      $('#clist', dlg).innerHTML = cats.map((c) => `<li><div class="grow"><input class="input" data-cid="${c.id}" value="${esc(c.name)}" aria-label="Nama kategori" maxlength="40"></div><span class="muted">${all.filter((p) => p.category_id === c.id).length} produk</span></li>`).join('');
    };
    paint();
    const err = (m) => { const e = $('#cerr', dlg); e.textContent = m; e.hidden = !m; };
    $('#clist', dlg).addEventListener('change', async (e) => {
      try { await repo.saveCategory({ id: e.target.dataset.cid, name: e.target.value }); cats = await repo.listCategories(); err(''); fillCats(); render(); toast('Kategori diperbarui.'); }
      catch (ex) { err(ex.message); cats = await repo.listCategories(); paint(); }
    });
    $('#cf', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await repo.saveCategory({ name: $('#cname', dlg).value }); cats = await repo.listCategories(); $('#cname', dlg).value = ''; err(''); paint(); fillCats(); }
      catch (ex) { err(ex.message); }
    });
  }

  /* ---------- event ---------- */
  root.addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) return form(all.find((p) => p.id === ed.dataset.edit));
    const pg = e.target.closest('[data-pg]');
    if (pg) { page += Number(pg.dataset.pg); render(); }
  });
  $('#add', root).addEventListener('click', () => form());
  $('#cats', root).addEventListener('click', manageCats);
  $('#q', root).addEventListener('input', (e) => { q = e.target.value; page = 1; render(); });
  $('#cat', root).addEventListener('change', (e) => { cat = e.target.value; page = 1; render(); });
  $('#st', root).addEventListener('change', (e) => { st = e.target.value; page = 1; render(); });
  $('#arch', root).addEventListener('change', (e) => { showArchived = e.target.checked; page = 1; render(); });
  $('#export', root).addEventListener('click', () => {
    const rows = filtered();
    const head = ['SKU', 'Barcode', 'Nama', 'Kategori', 'Satuan', 'Harga modal', 'Harga jual', 'Stok', 'Stok minimum', 'Status'];
    const csv = [head, ...rows.map((p) => [p.sku, p.barcode, p.name, catName(p.category_id), p.unit, p.cost, p.price, p.stock, p.min_stock, p.status])].map((r) => r.map(csvEscape).join(',')).join('\n');
    downloadFile('produk-tokokita.csv', csv);
    toast(`${rows.length} produk diekspor.`);
  });
  fillCats();
  render();
}
