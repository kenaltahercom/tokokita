/* Dashboard: semua angka dihitung dari transaksi nyata di penyimpanan lokal. */
import * as repo from '../repo.js';
import { icon } from '../icons.js';
import { $, $$, esc, rupiah, num, countUp, todayKey, addDays, dayKey, dayLabel, fmtDateTime, emptyState } from '../util.js';

let didCountUp = false;           // count-up hanya saat data pertama dimuat, tidak setiap refresh
let period = 7;

function sumBy(list, fn) { return list.reduce((s, x) => s + fn(x), 0); }

function compute(sales, expenses, products, accounts, n) {
  const today = todayKey();
  const start = addDays(today, -(n - 1));
  const prevStart = addDays(start, -n);
  const done = sales.filter((s) => s.status === 'completed');
  const inRange = (key, a, b) => key >= a && key <= b;
  const cur = done.filter((s) => inRange(dayKey(s.created_at), start, today));
  const prev = done.filter((s) => inRange(dayKey(s.created_at), prevStart, addDays(start, -1)));
  const curExp = expenses.filter((e) => inRange(e.date, start, today));
  const total = (list) => sumBy(list, (s) => s.total);
  const cogs = (list) => sumBy(list, (s) => sumBy(s.items, (l) => l.cost * l.qty));
  const gross = total(cur) - cogs(cur);
  const expTotal = sumBy(curExp, (e) => e.amount);
  const low = products.filter((p) => repo.stockStatus(p) !== 'aman');
  return {
    start, today, cur, prev, curExp, sales: total(cur), count: cur.length, gross, expTotal, net: gross - expTotal,
    prevSales: total(prev), prevCount: prev.length, hasPrev: prev.length > 0,
    cash: sumBy(accounts, (a) => a.balance), cashOnly: accounts.find((a) => a.id === 'acc-cash')?.balance || 0,
    low, out: products.filter((p) => p.stock <= 0).length, stockValue: sumBy(products, (p) => p.stock * p.cost), productCount: products.length,
  };
}

function trend(now, before, hasPrev) {
  if (!hasPrev || before <= 0) return '';                  // PRD: jangan tampilkan tren bila periode pembanding tidak ada
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return '<span class="muted">sama dengan periode lalu</span>';
  return `<span class="${pct > 0 ? 'trend-up' : 'trend-down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%</span> <span>vs periode lalu</span>`;
}

const days = (start, n) => Array.from({ length: n }, (_, i) => addDays(start, i));

function lineChart(keys, values, label) {
  const W = 640, H = 230, L = 56, R = 12, T = 14, B = 30;
  const max = Math.max(...values, 1);
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); return Math.ceil(max / p * 2) / 2 * p || 1; })();
  const x = (i) => L + (keys.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (keys.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / nice);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  const step = Math.ceil(keys.length / 8);
  const grid = [0, 1, 2, 3, 4].map((i) => { const v = (nice / 4) * i; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#E2E8E6"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#64748B">${v >= 1e6 ? num(v / 1e6, 1) + ' jt' : v >= 1e3 ? num(v / 1e3, 0) + ' rb' : v}</text>`; }).join('');
  const xl = keys.map((k, i) => (i % step === 0 || i === keys.length - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#64748B">${dayLabel(k)}</text>` : '')).join('');
  const dots = values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="#fff" stroke="#087F75" stroke-width="2.5"><title>${dayLabel(keys[i])}: ${rupiah(v)}</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    <defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#087F75" stop-opacity=".22"/><stop offset="1" stop-color="#087F75" stop-opacity="0"/></linearGradient></defs>
    ${grid}${xl}<polygon points="${x(0)},${y(0)} ${pts.join(' ')} ${x(keys.length - 1)},${y(0)}" fill="url(#ga)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#087F75" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${dots}</svg>`;
}

function barChart(keys, a, b, label) {
  const W = 640, H = 230, L = 56, R = 12, T = 14, B = 30;
  const max = Math.max(...a, ...b, 1);
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const nice = Math.ceil(max / p * 2) / 2 * p || 1;
  const y = (v) => T + (H - T - B) * (1 - v / nice);
  const slot = (W - L - R) / keys.length, bw = Math.max(3, Math.min(18, slot * 0.34));
  const step = Math.ceil(keys.length / 8);
  const grid = [0, 1, 2, 3, 4].map((i) => { const v = (nice / 4) * i; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#E2E8E6"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#64748B">${v >= 1e6 ? num(v / 1e6, 1) + ' jt' : v >= 1e3 ? num(v / 1e3, 0) + ' rb' : v}</text>`; }).join('');
  const bars = keys.map((k, i) => {
    const cx = L + slot * i + slot / 2;
    return `<rect x="${cx - bw - 1}" y="${y(a[i])}" width="${bw}" height="${y(0) - y(a[i])}" rx="3" fill="#087F75"><title>${dayLabel(k)} pemasukan: ${rupiah(a[i])}</title></rect>
      <rect x="${cx + 1}" y="${y(b[i])}" width="${bw}" height="${y(0) - y(b[i])}" rx="3" fill="#F59E0B"><title>${dayLabel(k)} pengeluaran: ${rupiah(b[i])}</title></rect>
      ${i % step === 0 || i === keys.length - 1 ? `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#64748B">${dayLabel(k)}</text>` : ''}`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${grid}${bars}</svg>`;
}

function dataTable(keys, cols) {
  return `<details><summary>Lihat tabel data</summary><div class="table-wrap"><table class="tbl"><thead><tr><th>Tanggal</th>${cols.map((c) => `<th class="r">${c.name}</th>`).join('')}</tr></thead><tbody>
    ${keys.map((k, i) => `<tr><td>${dayLabel(k)}</td>${cols.map((c) => `<td class="r num">${rupiah(c.vals[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}

export async function mount(root) {
  const [sales, expenses, products, accounts, categories] = await Promise.all([repo.listSales(), repo.listExpenses(), repo.listProducts(), repo.listAccounts(), repo.listCategories()]);
  if (!products.length && !sales.length) {
    root.innerHTML = `<div class="page-head"><div><h1>Dashboard</h1></div></div><div class="card">${emptyState({ img: 'empty-products', title: 'Toko Anda masih kosong', text: 'Tambahkan produk pertama, lalu mulai berjualan lewat Kasir.', action: '<a class="btn btn-primary" href="#/barang">Tambah produk</a>' })}</div>`;
    return;
  }
  const render = () => {
    const d = compute(sales, expenses, products, accounts, period);
    const keys = days(addDays(d.today, -((period === 1 ? 7 : period) - 1)), period === 1 ? 7 : period);
    const salesByDay = keys.map((k) => sumBy(sales.filter((s) => s.status === 'completed' && dayKey(s.created_at) === k), (s) => s.total));
    const expByDay = keys.map((k) => sumBy(expenses.filter((e) => e.date === k), (e) => e.amount));
    const label = period === 1 ? 'Hari ini' : `${period} hari terakhir`;
    const top = new Map();
    d.cur.forEach((s) => s.items.forEach((l) => { const t = top.get(l.product_id) || { name: l.name, unit: l.unit, qty: 0, rev: 0 }; t.qty += l.qty; t.rev += l.subtotal; top.set(l.product_id, t); }));
    const best = [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const recent = sales.slice(0, 6);
    const stat = (i, ico, name, val, sub, warn) => `<article class="card stat" style="--i:${i}"><div class="stat-top"><span class="stat-ico ${warn ? 'warn' : ''}">${icon(ico)}</span>${name}</div>
      <div class="stat-val" data-val="${val.v}" data-fmt="${val.f}">${val.f === 'rp' ? rupiah(val.v) : num(val.v)}</div><div class="stat-sub">${sub}</div></article>`;
    root.innerHTML = `
      <div class="page-head"><div><h1>Dashboard</h1><p>Ringkasan ${label.toLowerCase()} · diperbarui dari data di perangkat ini</p></div>
        <div class="seg" role="group" aria-label="Periode">${[[1, 'Hari ini'], [7, '7 hari'], [30, '30 hari']].map(([n, t]) => `<button type="button" data-p="${n}" aria-pressed="${n === period}">${t}</button>`).join('')}</div></div>
      <section class="stats" aria-label="Statistik">
        ${stat(0, 'banknote', 'Penjualan', { v: d.sales, f: 'rp' }, trend(d.sales, d.prevSales, d.hasPrev) || label)}
        ${stat(1, 'receipt', 'Transaksi', { v: d.count, f: 'n' }, trend(d.count, d.prevCount, d.hasPrev) || label)}
        ${stat(2, 'trending-up', 'Estimasi laba bersih', { v: d.net, f: 'rp' }, `Laba kotor ${rupiah(d.gross)} − biaya ${rupiah(d.expTotal)}`)}
        ${stat(3, 'wallet', 'Saldo kas & rekening', { v: d.cash, f: 'rp' }, `Kas tunai ${rupiah(d.cashOnly)}`)}
        ${stat(4, 'triangle-alert', 'Stok menipis', { v: d.low.length, f: 'n' }, d.out ? `<span class="badge b-bad">${d.out} habis</span>` : 'Tidak ada yang habis', true)}
      </section>
      <div class="grid-2">
        <section class="card"><div class="card-head"><h2>Penjualan harian</h2></div>
          <div class="chart">${d.sales || salesByDay.some(Boolean) ? lineChart(keys, salesByDay, `Grafik penjualan harian ${keys.length} hari terakhir`) + dataTable(keys, [{ name: 'Penjualan', vals: salesByDay }]) : emptyState({ img: 'empty-transactions', title: 'Belum ada penjualan', text: 'Grafik muncul setelah ada transaksi.' })}</div></section>
        <section class="card"><div class="card-head"><h2>Produk terlaris</h2><span class="muted">${label}</span></div>
          ${best.length ? `<ol class="mini-list">${best.map((b, i) => `<li><span class="rank">${i + 1}</span><div class="grow"><div class="t">${esc(b.name)}</div><div class="s">${num(b.qty)} ${esc(b.unit)} terjual</div></div><b class="num">${rupiah(b.rev)}</b></li>`).join('')}</ol>` : `<p class="muted card-pad">Belum ada penjualan pada periode ini.</p>`}</section>
      </div>
      <div class="grid-eq">
        <section class="card"><div class="card-head"><h2>Pemasukan vs pengeluaran</h2></div>
          <div class="chart-legend"><span><i style="background:#087F75"></i>Pemasukan (penjualan)</span><span><i style="background:#F59E0B"></i>Pengeluaran</span></div>
          <div class="chart">${barChart(keys, salesByDay, expByDay, 'Grafik batang pemasukan dan pengeluaran harian')}${dataTable(keys, [{ name: 'Pemasukan', vals: salesByDay }, { name: 'Pengeluaran', vals: expByDay }])}</div></section>
        <section class="card"><div class="card-head"><h2>Peringatan stok</h2><a href="#/stok" class="btn btn-ghost btn-sm">Kelola stok</a></div>
          ${d.low.length ? `<ul class="mini-list">${d.low.slice(0, 6).map((p) => { const st = repo.stockStatus(p); return `<li><div class="grow"><div class="t">${esc(p.name)}</div><div class="s">Minimum ${num(p.min_stock)} ${esc(p.unit)}</div></div><span class="badge ${st === 'habis' ? 'b-bad' : 'b-warn'}">${icon(st === 'habis' ? 'package-x' : 'triangle-alert')}${st === 'habis' ? 'Habis' : 'Menipis'} · ${num(p.stock)} ${esc(p.unit)}</span></li>`; }).join('')}</ul>` : `<p class="muted card-pad">${icon('circle-check', 'ico-sm')} Semua stok aman.</p>`}</section>
      </div>
      <div class="grid-eq">
        <section class="card"><div class="card-head"><h2>Transaksi terbaru</h2><a href="#/transaksi" class="btn btn-ghost btn-sm">Semua</a></div>
          ${recent.length ? `<ul class="mini-list">${recent.map((s) => `<li><div class="grow"><div class="t">${esc(s.official_number || s.number)}</div><div class="s">${fmtDateTime(s.created_at)} · ${s.items.length} item</div></div><div style="text-align:right"><b class="num">${rupiah(s.total)}</b><br>${s.status === 'void' ? '<span class="badge b-mute">Batal</span>' : s.sync === 'synced' ? `<span class="badge b-ok">${icon('circle-check')}Tersinkron</span>` : s.sync === 'conflict' ? `<span class="badge b-bad">${icon('triangle-alert')}Konflik</span>` : `<span class="badge b-info">${icon('clock')}Menunggu</span>`}</div></li>`).join('')}</ul>` : `<p class="muted card-pad">Belum ada transaksi.</p>`}</section>
        <section class="card"><div class="card-head"><h2>Ringkasan ${label.toLowerCase()}</h2></div>
          <dl class="kv card-pad"><dt>Laba kotor</dt><dd>${rupiah(d.gross)}</dd><dt>Pengeluaran operasional</dt><dd>${rupiah(d.expTotal)}</dd><dt>Estimasi laba bersih</dt><dd><b>${rupiah(d.net)}</b></dd><dt>Jumlah produk aktif</dt><dd>${num(d.productCount)}</dd><dt>Nilai persediaan (modal)</dt><dd>${rupiah(d.stockValue)}</dd></dl>
          <p class="field-hint card-pad" style="padding-top:0">Penjualan, laba, saldo kas, dan nilai persediaan adalah ukuran yang berbeda.</p></section>
      </div>`;
    if (!didCountUp) {
      $$('.stat-val', root).forEach((el) => countUp(el, Number(el.dataset.val), (v) => (el.dataset.fmt === 'rp' ? rupiah(v) : num(Math.round(v)))));
      didCountUp = true;
    }
    $$('[data-p]', root).forEach((b) => b.addEventListener('click', () => { period = Number(b.dataset.p); didCountUp = true; render(); $('[data-p][aria-pressed=true]', root)?.focus(); }));
  };
  render();
}
