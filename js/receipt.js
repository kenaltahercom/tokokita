/* Nota: HTML 58/80 mm, dicetak lewat window.print() (pilih "Simpan sebagai PDF" untuk PDF). */
import { esc, rupiah, num, fmtDateTime } from './util.js';
import { PAYMENT_LABEL } from './repo.js';

export function receiptHTML(sale, s) {
  const items = sale.items.map((l) => `
    <div class="item"><div>${esc(l.name)}</div>
      <div class="row sub"><span>${num(l.qty)} ${esc(l.unit)} × ${rupiah(l.price)}</span><span>${rupiah(l.qty * l.price)}</span></div>
      ${l.discount ? `<div class="row sub"><span>Diskon</span><span>-${rupiah(l.discount)}</span></div>` : ''}</div>`).join('');
  const void_ = sale.status === 'void' ? '<p class="c b">*** DIBATALKAN ***</p>' : '';
  const local = sale.sync !== 'synced' ? '<p class="c">Nomor sementara — belum tersinkron</p>' : '';
  return `<div class="receipt">
    <h1>${esc(s.storeName)}</h1>
    ${s.address ? `<p class="c">${esc(s.address)}</p>` : ''}${s.phone ? `<p class="c">Telp ${esc(s.phone)}</p>` : ''}
    <hr>
    <div class="row"><span>No</span><span>${esc(sale.official_number || sale.number)}</span></div>
    <div class="row"><span>Tanggal</span><span>${fmtDateTime(sale.created_at)}</span></div>
    ${sale.customer_name ? `<div class="row"><span>Pelanggan</span><span>${esc(sale.customer_name)}</span></div>` : ''}
    <hr>${items}<hr>
    <div class="row"><span>Subtotal</span><span>${rupiah(sale.subtotal)}</span></div>
    ${sale.discount ? `<div class="row"><span>Diskon</span><span>-${rupiah(sale.discount)}</span></div>` : ''}
    <div class="row b"><span>TOTAL</span><span>${rupiah(sale.total)}</span></div>
    ${sale.payments.map((p) => `<div class="row"><span>${PAYMENT_LABEL[p.method]}</span><span>${rupiah(p.amount)}</span></div>`).join('')}
    <div class="row"><span>Kembalian</span><span>${rupiah(sale.change)}</span></div>
    <hr>${void_}${local}<p class="c">${esc(s.receiptFooter)}</p></div>`;
}

export function printReceipt(sale, settings) {
  const area = document.getElementById('print-area');
  area.innerHTML = receiptHTML(sale, settings);
  const mm = settings.paper === '80' ? '80mm' : '58mm';
  document.documentElement.style.setProperty('--paper', mm);
  let st = document.getElementById('page-style');
  if (!st) { st = document.createElement('style'); st.id = 'page-style'; document.head.appendChild(st); }
  st.textContent = `@page { size: ${mm} auto; margin: 0; }`;
  window.print();
}
