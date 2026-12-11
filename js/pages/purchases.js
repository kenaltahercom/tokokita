/* Pembelian: pemasok, barang masuk (stok bertambah saat diterima), dan utang pemasok.
   Stok naik lewat mutasi 'purchase'; HPP dihitung rata-rata tertimbang bergerak. Pembelian stok bukan beban operasional. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, $$, esc, rupiah, num, fmtDate, fmtDateTime, todayKey, uuid, toast, openDialog, emptyState } from '../util.js';

const TABS = [['pembelian', 'Pembelian'], ['utang', 'Utang pemasok'], ['pemasok', 'Pemasok']];
const PAGE = 15;

const statusBadge = (p) => {
  const st = repo.purchaseStatus(p);
  return st === 'lunas' ? `<span class="badge b-ok">${icon('circle-check')}Lunas</span>`
    : st === 'sebagian' ? `<span class="badge b-warn">${icon('clock')}Dibayar sebagian</span>`
    : `<span class="badge b-bad">${icon('triangle-alert')}Belum dibayar</span>`;
};
const syncBadge = (p) => p.sync === 'synced' ? `<span class="badge b-ok">${icon('circle-check')}Tersinkron</span>`
  : p.sync === 'conflict' ? `<span class="badge b-bad">${icon('triangle-alert')}Konflik</span>`
  : `<span class="badge b-info">${icon('clock')}Menunggu sinkronisasi</span>`;

export async function mount(root, ctx) {
  let tab = TABS.some(([id]) => id === ctx.params.get('tab')) ? ctx.params.get('tab') : 'pembelian';
  let purchases = [], suppliers = [], products = [], accounts = [];
  let page = 1;
  const reload = async () => { [purchases, suppliers, products, accounts] = await Promise.all([repo.listPurchases(), repo.listSuppliers(), repo.listProducts(), repo.listAccounts()]); };
  await reload();

  root.innerHTML = `
    <div class="page-head"><div><h1>Pembelian</h1><p>Catat barang masuk dan pantau utang ke pemasok.</p></div>
      <div class="page-actions"><button class="btn btn-ghost" id="add-sup">${icon('plus')}Pemasok</button><button class="btn btn-primary" id="add-pur">${icon('plus')}Catat pembelian</button></div></div>
    <div class="tabs" role="tablist">${TABS.map(([id, l]) => `<button role="tab" data-tab="${id}">${l}</button>`).join('')}</div>
    <div id="body"></div>`;
  const body = () => $('#body', root);
  const errBox = '<div class="form-error" id="ferr" role="alert" hidden></div>';
  const showErr = (dlg, m) => { const e = $('#ferr', dlg); e.textContent = m; e.hidden = false; };
  const accOpts = () => [...accounts].sort((a, b) => (b.id === 'acc-cash') - (a.id === 'acc-cash')).map((a) => `<option value="${a.id}">${esc(a.name)} (${rupiah(a.balance)})</option>`).join('');

  /* ---------- tab: pembelian ---------- */
  function listPurchases() {
    const slice = purchases.slice((page - 1) * PAGE, page * PAGE);
    const pages = Math.max(1, Math.ceil(purchases.length / PAGE));
    if (!purchases.length) {
      body().innerHTML = `<div class="card">${emptyState({ img: 'empty-transactions', title: 'Belum ada pembelian', text: suppliers.length ? 'Catat barang masuk dari pemasok untuk menambah stok.' : 'Tambahkan pemasok terlebih dahulu, lalu catat pembelian.', action: `<button class="btn btn-primary" id="e-add">${icon('plus')}${suppliers.length ? 'Catat pembelian' : 'Tambah pemasok'}</button>` })}</div>`;
      $('#e-add', root).addEventListener('click', () => (suppliers.length ? purchaseForm() : supplierForm()));
      return;
    }
    body().innerHTML = `<div class="card"><div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Nomor</th><th>Tanggal</th><th>Pemasok</th><th class="r">Total</th><th class="r">Sisa utang</th><th>Status</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
      ${slice.map((p) => `<tr><td><div class="name">${esc(p.official_number || p.number)}</div>${p.invoice ? `<div class="sub">Faktur ${esc(p.invoice)}</div>` : ''}</td><td>${fmtDate(p.date + 'T12:00:00+07:00')}</td><td>${esc(p.supplier_name)}</td>
        <td class="r num"><b>${rupiah(p.total)}</b></td><td class="r num">${rupiah(repo.purchaseDue(p))}</td><td>${statusBadge(p)}</td><td class="r"><button class="btn btn-ghost btn-sm" data-view="${p.id}">Detail</button></td></tr>`).join('')}</tbody></table>
      <div class="row-cards">${slice.map((p) => `<div class="rc-item"><div class="rc-top"><div><div class="name">${esc(p.supplier_name)}</div><div class="sub">${esc(p.official_number || p.number)} · ${fmtDate(p.date + 'T12:00:00+07:00')}</div></div><b class="num">${rupiah(p.total)}</b></div>
        <div class="rc-top">${statusBadge(p)}<button class="btn btn-ghost btn-sm" data-view="${p.id}">Detail</button></div></div>`).join('')}</div></div>
      <div class="pager"><span>${purchases.length} pembelian · halaman ${page}/${pages}</span><span><button class="btn btn-ghost btn-sm" data-pg="-1" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left', 'ico-sm')}Sebelumnya</button> <button class="btn btn-ghost btn-sm" data-pg="1" ${page >= pages ? 'disabled' : ''}>Berikutnya${icon('chevron-right', 'ico-sm')}</button></span></div></div>`;
  }

  /* ---------- tab: utang ---------- */
  function listDebt() {
    const open = purchases.filter((p) => repo.purchaseDue(p) > 0).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    const total = open.reduce((s, p) => s + repo.purchaseDue(p), 0);
    const overdue = open.filter((p) => p.due_date && p.due_date < todayKey()).length;
    body().innerHTML = `<div class="stats" style="margin-bottom:16px">
      <div class="stat"><div class="stat-top"><span class="stat-ico">${icon('wallet')}</span><span class="lbl">Total utang</span></div><div class="stat-val num">${rupiah(total)}</div><div class="stat-sub">${open.length} tagihan terbuka</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-ico">${icon('triangle-alert')}</span><span class="lbl">Lewat jatuh tempo</span></div><div class="stat-val num">${overdue}</div><div class="stat-sub">tagihan</div></div></div>
      <div class="card">${open.length ? `<div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Pembelian</th><th>Pemasok</th><th>Jatuh tempo</th><th class="r">Sisa</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
      ${open.map((p) => { const late = p.due_date && p.due_date < todayKey(); return `<tr><td><div class="name">${esc(p.official_number || p.number)}</div><div class="sub">${fmtDate(p.date + 'T12:00:00+07:00')}</div></td><td>${esc(p.supplier_name)}</td>
        <td>${p.due_date ? fmtDate(p.due_date + 'T12:00:00+07:00') : '—'} ${late ? `<span class="badge b-bad">${icon('triangle-alert')}Terlambat</span>` : ''}</td><td class="r num"><b>${rupiah(repo.purchaseDue(p))}</b></td>
        <td class="r"><button class="btn btn-primary btn-sm" data-pay="${p.id}">Bayar</button></td></tr>`; }).join('')}</tbody></table>
      <div class="row-cards">${open.map((p) => `<div class="rc-item"><div class="rc-top"><div><div class="name">${esc(p.supplier_name)}</div><div class="sub">${esc(p.official_number || p.number)} · tempo ${p.due_date ? fmtDate(p.due_date + 'T12:00:00+07:00') : '—'}</div></div><b class="num">${rupiah(repo.purchaseDue(p))}</b></div><div class="rc-actions"><button class="btn btn-primary btn-sm" data-pay="${p.id}">Bayar</button></div></div>`).join('')}</div></div>`
      : emptyState({ img: 'backup-success', title: 'Tidak ada utang', text: 'Semua pembelian sudah lunas.' })}</div>`;
  }

  /* ---------- tab: pemasok ---------- */
  function listSup() {
    if (!suppliers.length) { body().innerHTML = `<div class="card">${emptyState({ img: 'empty-products', title: 'Belum ada pemasok', text: 'Tambahkan pemasok untuk mencatat pembelian.', action: `<button class="btn btn-primary" id="e-add">${icon('plus')}Tambah pemasok</button>` })}</div>`; $('#e-add', root).addEventListener('click', () => supplierForm()); return; }
    const debt = (id) => purchases.filter((p) => p.supplier_id === id).reduce((s, p) => s + repo.purchaseDue(p), 0);
    body().innerHTML = `<div class="card"><div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Pemasok</th><th>Kontak</th><th class="r">Utang</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
      ${suppliers.map((s) => `<tr><td><div class="name">${esc(s.name)}</div><div class="sub">${esc(s.address || '')}</div></td><td>${esc(s.phone || '—')}</td><td class="r num"><b>${rupiah(debt(s.id))}</b></td><td class="r"><button class="icon-btn" data-edit-sup="${s.id}" aria-label="Ubah ${esc(s.name)}">${icon('pencil')}</button></td></tr>`).join('')}</tbody></table>
      <div class="row-cards">${suppliers.map((s) => `<div class="rc-item"><div class="rc-top"><div><div class="name">${esc(s.name)}</div><div class="sub">${esc(s.phone || '—')}</div></div><b class="num">${rupiah(debt(s.id))}</b></div><div class="rc-actions"><button class="btn btn-ghost btn-sm" data-edit-sup="${s.id}">Ubah</button></div></div>`).join('')}</div></div></div>`;
  }

  const views = { pembelian: listPurchases, utang: listDebt, pemasok: listSup };
  function show(t) {
    tab = t;
    $$('[data-tab]', root).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    views[t]();
  }
  const refresh = async () => { await reload(); show(tab); };

  /* ---------- form pemasok ---------- */
  function supplierForm(s, after) {
    s = s || { name: '', phone: '', address: '', note: '' };
    const dlg = openDialog(`<form class="dlg-body" novalidate>
      <div class="dlg-head"><h2 class="dlg-title">${s.id ? 'Ubah pemasok' : 'Tambah pemasok'}</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div class="form-grid">
        <div class="field span-2"><label for="s-name">Nama pemasok</label><input class="input" id="s-name" maxlength="80" value="${esc(s.name)}"></div>
        <div class="field"><label for="s-phone">Telepon</label><input class="input" id="s-phone" inputmode="tel" maxlength="20" value="${esc(s.phone)}"></div>
        <div class="field"><label for="s-addr">Alamat</label><input class="input" id="s-addr" maxlength="120" value="${esc(s.address)}"></div>
        <div class="field span-2"><label for="s-note">Catatan</label><input class="input" id="s-note" maxlength="120" value="${esc(s.note)}"></div>
      </div>${errBox}<div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div></form>`, { cls: 'dlg-lg', label: 'Pemasok' });
    $('#s-name', dlg).focus();
    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const saved = await repo.saveSupplier({ id: s.id, name: $('#s-name', dlg).value, phone: $('#s-phone', dlg).value, address: $('#s-addr', dlg).value, note: $('#s-note', dlg).value });
        dlg.close(); sync.kick(); toast('Pemasok disimpan di perangkat.');
        await refresh(); if (after) after(saved);
      } catch (ex) { showErr(dlg, ex.message || String(ex)); }
    });
  }

  /* ---------- form pembelian ---------- */
  function purchaseForm(preSupplier) {
    if (!suppliers.length) return supplierForm();
    if (!products.length) return toast('Tambahkan produk di menu Barang terlebih dahulu.', 'warning');
    const operationId = uuid();
    const prodOpts = products.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.unit)})</option>`).join('');
    const dlg = openDialog(`<form class="dlg-body" novalidate>
      <div class="dlg-head"><h2 class="dlg-title">Catat pembelian</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div class="form-grid">
        <div class="field"><label for="b-sup">Pemasok</label><select class="input" id="b-sup">${suppliers.map((s) => `<option value="${s.id}" ${s.id === preSupplier ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="b-date">Tanggal</label><input class="input" type="date" id="b-date" value="${todayKey()}" max="${todayKey()}"></div>
        <div class="field span-2"><label for="b-inv">Nomor faktur pemasok (opsional)</label><input class="input" id="b-inv" maxlength="40"></div>
      </div>
      <div class="lbl" style="margin-top:6px">Barang diterima</div>
      <div id="rows" class="stack" style="gap:8px"></div>
      <div><button type="button" class="btn btn-ghost btn-sm" id="b-addrow">${icon('plus', 'ico-sm')}Tambah barang</button></div>
      <div class="form-grid">
        <div class="field"><label for="b-disc">Diskon</label><div class="prefix"><span>Rp</span><input class="input num" id="b-disc" inputmode="numeric" value="0"></div></div>
        <div class="field"><label for="b-extra">Biaya tambahan (ongkir, dll.)</label><div class="prefix"><span>Rp</span><input class="input num" id="b-extra" inputmode="numeric" value="0"></div></div>
        <div class="field"><label for="b-paid">Dibayar sekarang</label><div class="prefix"><span>Rp</span><input class="input num" id="b-paid" inputmode="numeric" value="0"></div><span class="field-hint">Kosongkan atau 0 bila belum dibayar (menjadi utang).</span></div>
        <div class="field"><label for="b-acc">Dibayar dari</label><select class="input" id="b-acc">${accOpts()}</select></div>
        <div class="field" id="due-f"><label for="b-due">Jatuh tempo utang</label><input class="input" type="date" id="b-due" min="${todayKey()}"></div>
      </div>
      <div class="change-box" aria-live="polite"><span>Total pembelian · sisa utang <b id="b-due-v">Rp0</b></span><span class="v" id="b-total">Rp0</span></div>
      ${errBox}
      <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary btn-lg" type="submit">Simpan pembelian</button></div></form>`, { cls: 'dlg-lg', label: 'Catat pembelian' });

    const rows = $('#rows', dlg);
    const addRow = () => {
      const r = document.createElement('div');
      r.className = 'form-grid'; r.dataset.row = '1';
      r.style.cssText = 'grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) auto;align-items:end';
      r.innerHTML = `<div class="field"><label>Produk<select class="input" data-f="p">${prodOpts}</select></label></div>
        <div class="field"><label>Jumlah<input class="input num" data-f="q" inputmode="decimal" value="1"></label></div>
        <div class="field"><label>Harga beli<input class="input num" data-f="c" inputmode="numeric"></label></div>
        <button type="button" class="icon-btn" data-rm aria-label="Hapus baris">${icon('trash-2')}</button>`;
      rows.appendChild(r);
      const setCost = () => { $('[data-f=c]', r).value = products.find((p) => p.id === $('[data-f=p]', r).value)?.cost ?? 0; };
      $('[data-f=p]', r).addEventListener('change', () => { setCost(); calc(); });
      setCost();
    };
    const val = (sel) => Number(String($(sel, dlg).value).replace(',', '.').replace(/[^\d.-]/g, '')) || 0;
    const lines = () => $$('[data-row]', rows).map((r) => ({ product_id: $('[data-f=p]', r).value, qty: Number(String($('[data-f=q]', r).value).replace(',', '.')) || 0, unit_cost: Number(String($('[data-f=c]', r).value).replace(/[^\d]/g, '')) || 0 }));
    function calc() {
      const sub = lines().reduce((s, l) => s + Math.round(l.qty * l.unit_cost), 0);
      const total = Math.max(0, sub - val('#b-disc') + val('#b-extra'));
      const due = total - val('#b-paid');
      $('#b-total', dlg).textContent = rupiah(total);
      $('#b-due-v', dlg).textContent = rupiah(Math.max(0, due));
      $('#due-f', dlg).hidden = due <= 0;
    }
    dlg.addEventListener('input', calc);
    rows.addEventListener('click', (e) => { if (e.target.closest('[data-rm]') && $$('[data-row]', rows).length > 1) { e.target.closest('[data-row]').remove(); calc(); } });
    $('#b-addrow', dlg).addEventListener('click', () => { addRow(); calc(); });
    addRow(); calc();

    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', dlg); btn.disabled = true; btn.classList.add('is-loading');
      try {
        const p = await repo.createPurchase({
          supplier_id: $('#b-sup', dlg).value, invoice: $('#b-inv', dlg).value, date: $('#b-date', dlg).value, items: lines(),
          discount: val('#b-disc'), extra: val('#b-extra'), paid: val('#b-paid'), account_id: $('#b-acc', dlg).value, due_date: $('#b-due', dlg).value, operationId,
        });
        dlg.close(); sync.kick();
        toast(`Pembelian ${rupiah(p.total)} dicatat. Stok bertambah, tersimpan di perangkat.`);
        await refresh();
      } catch (ex) { showErr(dlg, ex.message || String(ex)); btn.disabled = false; btn.classList.remove('is-loading'); }
    });
  }

  /* ---------- detail & bayar ---------- */
  function detail(id) {
    const p = purchases.find((x) => x.id === id);
    const dlg = openDialog(`<div class="dlg-body">
      <div class="dlg-head"><div><h2 class="dlg-title">${esc(p.official_number || p.number)}</h2><div class="muted">${esc(p.supplier_name)} · ${fmtDate(p.date + 'T12:00:00+07:00')}${p.invoice ? ' · Faktur ' + esc(p.invoice) : ''}</div></div><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div>${statusBadge(p)} ${syncBadge(p)}</div>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Barang</th><th class="r">Jumlah</th><th class="r">Harga beli</th><th class="r">Subtotal</th></tr></thead><tbody>
        ${p.items.map((l) => `<tr><td>${esc(l.name)}</td><td class="r num">${num(l.qty)} ${esc(l.unit)}</td><td class="r num">${rupiah(l.unit_cost)}</td><td class="r num">${rupiah(l.subtotal)}</td></tr>`).join('')}</tbody></table></div>
      <dl class="kv"><dt>Subtotal</dt><dd>${rupiah(p.subtotal)}</dd>${p.discount ? `<dt>Diskon</dt><dd>-${rupiah(p.discount)}</dd>` : ''}${p.extra ? `<dt>Biaya tambahan</dt><dd>${rupiah(p.extra)}</dd>` : ''}<dt><b>Total</b></dt><dd><b>${rupiah(p.total)}</b></dd><dt>Dibayar</dt><dd>${rupiah(p.paid)}</dd><dt>Sisa utang</dt><dd><b>${rupiah(repo.purchaseDue(p))}</b></dd></dl>
      ${p.payments.length ? `<div class="lbl">Riwayat pembayaran</div><ul class="mini-list">${p.payments.map((x) => `<li>${fmtDateTime(x.created_at)} · ${rupiah(x.amount)} · ${esc(accounts.find((a) => a.id === x.account_id)?.name || '—')}</li>`).join('')}</ul>` : ''}
      <div class="dlg-actions">${repo.purchaseDue(p) > 0 ? `<button class="btn btn-primary" data-pay="${p.id}">Bayar utang</button>` : ''}<button class="btn btn-ghost" data-close>Tutup</button></div></div>`, { cls: 'dlg-lg', label: 'Detail pembelian' });
    dlg.addEventListener('click', (e) => { const b = e.target.closest('[data-pay]'); if (b) { dlg.close(); payForm(b.dataset.pay); } });
  }

  function payForm(id) {
    const p = purchases.find((x) => x.id === id);
    const due = repo.purchaseDue(p);
    const dlg = openDialog(`<form class="dlg-body" novalidate>
      <div class="dlg-head"><h2 class="dlg-title">Bayar utang</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <p class="muted" style="margin:0">${esc(p.supplier_name)} · ${esc(p.official_number || p.number)} · sisa <b>${rupiah(due)}</b></p>
      <div class="form-grid">
        <div class="field"><label for="y-amt">Nominal</label><div class="prefix"><span>Rp</span><input class="input num" id="y-amt" inputmode="numeric" value="${due}"></div></div>
        <div class="field"><label for="y-acc">Dibayar dari</label><select class="input" id="y-acc">${accOpts()}</select></div>
      </div><p class="field-hint" style="margin:0">Pelunasan utang mengurangi saldo akun dan sisa utang. Ini bukan beban baru.</p>${errBox}
      <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary" type="submit">Bayar</button></div></form>`, { cls: 'dlg-sm', label: 'Bayar utang' });
    $('#y-amt', dlg).select();
    $('form', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await repo.payPurchase(id, { amount: String($('#y-amt', dlg).value).replace(/[^\d]/g, ''), account_id: $('#y-acc', dlg).value });
        dlg.close(); sync.kick(); toast('Pembayaran dicatat di perangkat.'); await refresh();
      } catch (ex) { showErr(dlg, ex.message || String(ex)); }
    });
  }

  /* ---------- event ---------- */
  $$('[data-tab]', root).forEach((b) => b.addEventListener('click', () => { page = 1; show(b.dataset.tab); }));
  $('#add-sup', root).addEventListener('click', () => supplierForm());
  $('#add-pur', root).addEventListener('click', () => purchaseForm());
  root.addEventListener('click', (e) => {
    const t = (sel) => e.target.closest(sel);
    if (t('[data-pg]')) { page += Number(t('[data-pg]').dataset.pg); show(tab); }
    else if (t('[data-view]')) detail(t('[data-view]').dataset.view);
    else if (t('[data-pay]') && !t('dialog')) payForm(t('[data-pay]').dataset.pay);
    else if (t('[data-edit-sup]')) supplierForm(suppliers.find((s) => s.id === t('[data-edit-sup]').dataset.editSup));
  });
  show(tab);
}
