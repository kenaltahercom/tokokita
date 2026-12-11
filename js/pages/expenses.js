/* Pengeluaran: catat biaya operasional per akun kas, filter periode, ekspor CSV.
   Catatan append-only: tidak ada hapus (PRD §8). Pengeluaran mengurangi saldo akun lewat mutasi kas. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, esc, rupiah, fmtDate, todayKey, toast, openDialog, emptyState, csvEscape, downloadFile } from '../util.js';

const PAGE = 15;
const monthStart = () => todayKey().slice(0, 8) + '01';

const syncBadge = (e) => e.sync === 'synced' ? `<span class="badge b-ok">${icon('circle-check')}Tersinkron</span>`
  : e.sync === 'conflict' ? `<span class="badge b-bad">${icon('triangle-alert')}Konflik</span>`
  : `<span class="badge b-info">${icon('clock')}Menunggu sinkronisasi</span>`;

export async function mount(root) {
  let rows = await repo.listExpenses();
  let accounts = await repo.listAccounts();
  let from = monthStart(), to = todayKey(), cat = '', page = 1;
  const accName = (id) => accounts.find((a) => a.id === id)?.name || '—';

  root.innerHTML = `
    <div class="page-head"><div><h1>Pengeluaran</h1><p>Biaya operasional toko. Pembelian stok bukan beban operasional.</p></div>
      <div class="page-actions"><button class="btn btn-ghost" id="export">${icon('download')}Ekspor CSV</button><button class="btn btn-primary" id="add">${icon('plus')}Catat pengeluaran</button></div></div>
    <div class="toolbar">
      <label class="field" style="grid-auto-flow:column;align-items:center;gap:8px"><span class="lbl">Dari</span><input class="input" type="date" id="from" value="${from}" style="width:auto"></label>
      <label class="field" style="grid-auto-flow:column;align-items:center;gap:8px"><span class="lbl">Sampai</span><input class="input" type="date" id="to" value="${to}" style="width:auto"></label>
      <select class="input" id="cat" aria-label="Filter kategori biaya" style="width:auto"><option value="">Semua kategori</option>${repo.EXPENSE_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select>
    </div>
    <div class="stats" id="sum"></div>
    <div class="card" id="list"></div>`;

  const filtered = () => rows.filter((e) => (!from || e.date >= from) && (!to || e.date <= to) && (!cat || e.category === cat));

  function render() {
    const f = filtered();
    const total = f.reduce((s, e) => s + e.amount, 0);
    const byCat = {};
    f.forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
    $('#sum', root).innerHTML = `
      <div class="stat"><div class="stat-top"><span class="stat-ico">${icon('wallet')}</span><span class="lbl">Total pengeluaran</span></div><div class="stat-val num">${rupiah(total)}</div><div class="stat-sub">${from ? fmtDate(from + 'T12:00:00+07:00') : 'Awal'} – ${to ? fmtDate(to + 'T12:00:00+07:00') : 'Sekarang'}</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-ico">${icon('receipt')}</span><span class="lbl">Jumlah catatan</span></div><div class="stat-val num">${f.length}</div><div class="stat-sub">pada periode terpilih</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-ico">${icon('arrow-up-right')}</span><span class="lbl">Kategori terbesar</span></div><div class="stat-val">${top ? esc(top[0]) : '—'}</div><div class="stat-sub">${top ? rupiah(top[1]) : 'belum ada data'}</div></div>`;

    const pages = Math.max(1, Math.ceil(f.length / PAGE));
    page = Math.min(page, pages);
    const slice = f.slice((page - 1) * PAGE, page * PAGE);
    const el = $('#list', root);
    if (!rows.length) { el.innerHTML = emptyState({ img: 'empty-transactions', title: 'Belum ada pengeluaran', text: 'Catat listrik, sewa, gaji, dan biaya lain agar estimasi laba bersih akurat.', action: `<button class="btn btn-primary" id="add2">${icon('plus')}Catat pengeluaran</button>` }); $('#add2', root)?.addEventListener('click', form); return; }
    if (!f.length) { el.innerHTML = emptyState({ img: 'empty-search', title: 'Tidak ada pengeluaran', text: 'Tidak ada catatan pada periode atau kategori ini.' }); return; }
    el.innerHTML = `
      <div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Tanggal</th><th>Kategori</th><th>Akun</th><th>Catatan</th><th class="r">Nominal</th><th>Status</th></tr></thead><tbody>
        ${slice.map((e) => `<tr><td>${fmtDate(e.date + 'T12:00:00+07:00')}</td><td><b>${esc(e.category)}</b></td><td>${esc(accName(e.account_id))}</td><td>${esc(e.note || '—')}</td><td class="r num"><b>${rupiah(e.amount)}</b></td><td>${syncBadge(e)}</td></tr>`).join('')}</tbody></table>
        <div class="row-cards">${slice.map((e) => `<div class="rc-item"><div class="rc-top"><div><div class="name">${esc(e.category)}</div><div class="sub">${fmtDate(e.date + 'T12:00:00+07:00')} · ${esc(accName(e.account_id))}</div></div><b class="num">${rupiah(e.amount)}</b></div>${e.note ? `<div class="sub">${esc(e.note)}</div>` : ''}<div>${syncBadge(e)}</div></div>`).join('')}</div></div>
      <div class="pager"><span>${f.length} catatan · halaman ${page}/${pages}</span><span><button class="btn btn-ghost btn-sm" data-pg="-1" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left', 'ico-sm')}Sebelumnya</button> <button class="btn btn-ghost btn-sm" data-pg="1" ${page >= pages ? 'disabled' : ''}>Berikutnya${icon('chevron-right', 'ico-sm')}</button></span></div>`;
  }

  function form() {
    const dlg = openDialog(`
      <form class="dlg-body" novalidate>
        <div class="dlg-head"><h2 class="dlg-title">Catat pengeluaran</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
        <div class="form-grid">
          <div class="field"><label for="e-date">Tanggal</label><input class="input" type="date" id="e-date" value="${todayKey()}" max="${todayKey()}"></div>
          <div class="field"><label for="e-cat">Kategori</label><select class="input" id="e-cat">${repo.EXPENSE_CATEGORIES.map((c) => `<option>${c}</option>`).join('')}</select></div>
          <div class="field"><label for="e-amt">Nominal</label><div class="prefix"><span>Rp</span><input class="input num" id="e-amt" inputmode="numeric" autocomplete="off"></div></div>
          <div class="field"><label for="e-acc">Dibayar dari</label><select class="input" id="e-acc">${accounts.map((a) => `<option value="${a.id}">${esc(a.name)} (${rupiah(a.balance)})</option>`).join('')}</select></div>
          <div class="field span-2"><label for="e-note">Catatan (opsional)</label><input class="input" id="e-note" maxlength="120"></div>
        </div>
        <div class="form-error" id="ferr" role="alert" hidden></div>
        <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div>
      </form>`, { cls: 'dlg-lg', label: 'Catat pengeluaran' });
    $('#e-amt', dlg).focus();
    $('form', dlg).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = $('button[type=submit]', dlg);
      btn.disabled = true; btn.classList.add('is-loading');
      try {
        const e = await repo.addExpense({
          date: $('#e-date', dlg).value, category: $('#e-cat', dlg).value,
          amount: String($('#e-amt', dlg).value).replace(/[^\d]/g, ''), account_id: $('#e-acc', dlg).value, note: $('#e-note', dlg).value,
        });
        dlg.close();
        rows = await repo.listExpenses(); accounts = await repo.listAccounts();
        render(); sync.kick();
        toast(`Pengeluaran ${rupiah(e.amount)} tersimpan di perangkat.`);
      } catch (ex) {
        const err = $('#ferr', dlg); err.textContent = ex.message || String(ex); err.hidden = false;
        btn.disabled = false; btn.classList.remove('is-loading');
      }
    });
  }

  $('#add', root).addEventListener('click', form);
  $('#from', root).addEventListener('change', (e) => { from = e.target.value; page = 1; render(); });
  $('#to', root).addEventListener('change', (e) => { to = e.target.value; page = 1; render(); });
  $('#cat', root).addEventListener('change', (e) => { cat = e.target.value; page = 1; render(); });
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-pg]'); if (b) { page += Number(b.dataset.pg); render(); } });
  $('#export', root).addEventListener('click', () => {
    const f = filtered();
    if (!f.length) return toast('Tidak ada data untuk diekspor pada periode ini.', 'warning');
    const head = ['tanggal', 'kategori', 'akun', 'nominal', 'catatan', 'status_sinkron'];
    const body = f.map((e) => [e.date, e.category, accName(e.account_id), e.amount, e.note, e.sync].map(csvEscape).join(','));
    downloadFile(`pengeluaran-${from || 'awal'}_${to || 'kini'}.csv`, [head.join(','), ...body].join('\n'));
  });
  render();
}
