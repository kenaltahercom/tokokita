/* Riwayat penjualan: cari, filter tanggal, detail, cetak ulang, pembatalan (reversal, bukan hapus). */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, esc, rupiah, num, fmtDateTime, dayKey, toast, openDialog, emptyState, confirmDialog } from '../util.js';
import { printReceipt } from '../receipt.js';

const PAGE = 15;

const syncBadge = (s) => s.status === 'void' ? '<span class="badge b-mute">Dibatalkan</span>'
  : s.sync === 'synced' ? `<span class="badge b-ok">${icon('circle-check')}Tersinkron</span>`
  : s.sync === 'conflict' ? `<span class="badge b-bad">${icon('triangle-alert')}Konflik</span>`
  : `<span class="badge b-info">${icon('clock')}Menunggu sinkronisasi</span>`;

export async function mount(root, ctx) {
  let sales = await repo.listSales();
  let q = '', from = '', to = '', page = 1;
  const settings = ctx.settings;

  root.innerHTML = `
    <div class="page-head"><div><h1>Transaksi</h1><p>Riwayat penjualan. Nomor sementara berganti menjadi nomor resmi setelah tersinkron.</p></div></div>
    <div class="toolbar">
      <div class="grow">${icon('search')}<input class="input" id="q" type="search" placeholder="Cari nomor nota atau pelanggan" aria-label="Cari transaksi"></div>
      <label class="field" style="grid-auto-flow:column;align-items:center;gap:8px"><span class="lbl">Dari</span><input class="input" type="date" id="from" style="width:auto"></label>
      <label class="field" style="grid-auto-flow:column;align-items:center;gap:8px"><span class="lbl">Sampai</span><input class="input" type="date" id="to" style="width:auto"></label>
    </div>
    <div class="card" id="list"></div>`;

  const filtered = () => {
    const term = q.trim().toLowerCase();
    return sales.filter((s) => (!term || s.number.toLowerCase().includes(term) || (s.official_number || '').toLowerCase().includes(term) || s.customer_name.toLowerCase().includes(term))
      && (!from || dayKey(s.created_at) >= from) && (!to || dayKey(s.created_at) <= to));
  };

  function render() {
    const rows = filtered();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(page, pages);
    const slice = rows.slice((page - 1) * PAGE, page * PAGE);
    const el = $('#list', root);
    if (!sales.length) { el.innerHTML = emptyState({ img: 'empty-transactions', title: 'Belum ada transaksi', text: 'Transaksi dari Kasir akan muncul di sini.', action: '<a class="btn btn-primary" href="#/kasir">Buka Kasir</a>' }); return; }
    if (!rows.length) { el.innerHTML = emptyState({ img: 'empty-search', title: 'Transaksi tidak ditemukan', text: 'Ubah kata kunci atau rentang tanggal.' }); return; }
    const total = rows.filter((s) => s.status === 'completed').reduce((a, s) => a + s.total, 0);
    el.innerHTML = `
      <div class="table-wrap to-cards"><table class="tbl"><thead><tr><th>Nota</th><th>Waktu</th><th class="r">Item</th><th class="r">Total</th><th>Status</th><th><span class="sr-only">Aksi</span></th></tr></thead><tbody>
        ${slice.map((s) => `<tr><td><div class="name">${esc(s.official_number || s.number)}</div>${s.official_number && s.official_number !== s.number ? `<div class="sub">Lokal: ${esc(s.number)}</div>` : ''}</td>
          <td>${fmtDateTime(s.created_at)}</td><td class="r num">${s.items.length}</td><td class="r num"><b>${rupiah(s.total)}</b></td><td>${syncBadge(s)}</td>
          <td class="r"><button class="btn btn-ghost btn-sm" data-view="${s.id}">Detail</button></td></tr>`).join('')}</tbody></table>
        <div class="row-cards">${slice.map((s) => `<div class="rc-item"><div class="rc-top"><div><div class="name">${esc(s.official_number || s.number)}</div><div class="sub">${fmtDateTime(s.created_at)} · ${s.items.length} item</div></div><b class="num">${rupiah(s.total)}</b></div>
          <div class="rc-top">${syncBadge(s)}<button class="btn btn-ghost btn-sm" data-view="${s.id}">Detail</button></div></div>`).join('')}</div></div>
      <div class="pager"><span>${rows.length} transaksi · total ${rupiah(total)} · halaman ${page}/${pages}</span><span><button class="btn btn-ghost btn-sm" data-pg="-1" ${page <= 1 ? 'disabled' : ''}>${icon('chevron-left', 'ico-sm')}Sebelumnya</button> <button class="btn btn-ghost btn-sm" data-pg="1" ${page >= pages ? 'disabled' : ''}>Berikutnya${icon('chevron-right', 'ico-sm')}</button></span></div>`;
  }

  function detail(id) {
    const s = sales.find((x) => x.id === id);
    const dlg = openDialog(`<div class="dlg-body">
      <div class="dlg-head"><div><h2 class="dlg-title">${esc(s.official_number || s.number)}</h2><div class="muted">${fmtDateTime(s.created_at)}${s.customer_name ? ' · ' + esc(s.customer_name) : ''}</div></div><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div>${syncBadge(s)} ${s.sync === 'conflict' ? '<a class="btn btn-ghost btn-sm" href="#/pengaturan?tab=sync" data-close>Periksa</a>' : ''}</div>
      ${s.status === 'void' ? `<div class="callout bad">${icon('circle-alert')}<div><b>Dibatalkan</b> ${fmtDateTime(s.voided_at)}<br>Alasan: ${esc(s.void_reason)}</div></div>` : ''}
      <div class="table-wrap"><table class="tbl"><thead><tr><th>Item</th><th class="r">Jumlah</th><th class="r">Subtotal</th></tr></thead><tbody>
        ${s.items.map((l) => `<tr><td>${esc(l.name)}<div class="sub">${rupiah(l.price)} / ${esc(l.unit)}${l.discount ? ' · diskon ' + rupiah(l.discount) : ''}</div></td><td class="r num">${num(l.qty)} ${esc(l.unit)}</td><td class="r num">${rupiah(l.subtotal)}</td></tr>`).join('')}</tbody></table></div>
      <dl class="kv"><dt>Subtotal</dt><dd>${rupiah(s.subtotal)}</dd>${s.discount ? `<dt>Diskon</dt><dd>-${rupiah(s.discount)}</dd>` : ''}<dt><b>Total</b></dt><dd><b>${rupiah(s.total)}</b></dd>
        ${s.payments.map((p) => `<dt>${repo.PAYMENT_LABEL[p.method]}</dt><dd>${rupiah(p.amount)}</dd>`).join('')}<dt>Kembalian</dt><dd>${rupiah(s.change)}</dd></dl>
      <div class="dlg-actions"><button class="btn btn-ghost" id="reprint">${icon('printer')}Cetak ulang</button>
        ${s.status === 'completed' ? `<button class="btn btn-ghost" id="void" style="color:var(--bad-fg)">Batalkan transaksi</button>` : ''}</div></div>`, { cls: 'dlg-lg', label: 'Detail transaksi' });
    $('#reprint', dlg).addEventListener('click', () => printReceipt(s, settings));
    $('#void', dlg)?.addEventListener('click', async () => {
      const reasonDlg = openDialog(`<form class="dlg-body" novalidate><h2 class="dlg-title">Batalkan ${esc(s.number)}?</h2>
        <p class="dlg-text">Stok ${s.items.length} produk akan dikembalikan dan kas dikurangi ${rupiah(s.total - s.change + s.change)}. Transaksi tidak dihapus; pembatalan tercatat dengan alasan.</p>
        <div class="field"><label for="why">Alasan pembatalan</label><input class="input" id="why" maxlength="120" required></div>
        <div class="form-error" id="werr" role="alert" hidden></div>
        <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Kembali</button><button class="btn btn-danger" type="submit">Batalkan transaksi</button></div></form>`, { cls: 'dlg-sm', label: 'Batalkan transaksi' });
      $('#why', reasonDlg).focus();
      $('form', reasonDlg).addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await repo.voidSale(s.id, $('#why', reasonDlg).value);
          reasonDlg.close(); dlg.close();
          sales = await repo.listSales(); render(); sync.kick();
          toast('Transaksi dibatalkan. Stok dikembalikan.');
        } catch (ex) { const w = $('#werr', reasonDlg); w.textContent = ex.message; w.hidden = false; }
      });
    });
  }

  root.addEventListener('click', (e) => {
    const v = e.target.closest('[data-view]');
    if (v) return detail(v.dataset.view);
    const pg = e.target.closest('[data-pg]');
    if (pg) { page += Number(pg.dataset.pg); render(); }
  });
  $('#q', root).addEventListener('input', (e) => { q = e.target.value; page = 1; render(); });
  $('#from', root).addEventListener('change', (e) => { from = e.target.value; page = 1; render(); });
  $('#to', root).addEventListener('change', (e) => { to = e.target.value; page = 1; render(); });
  const refresh = async () => { sales = await repo.listSales(); render(); };
  sync.on('synced', refresh);
  render();
  return () => sync.off('synced', refresh);
}
