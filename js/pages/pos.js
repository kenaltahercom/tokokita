/* Kasir / POS: grid produk, keranjang, pembayaran (tunai/transfer/QRIS/campuran), nota. Checkout idempotent. */
import * as repo from '../repo.js';
import * as sync from '../sync.js';
import { icon } from '../icons.js';
import { $, $$, esc, rupiah, num, r3, uuid, toast, openDialog, emptyState, AppError } from '../util.js';
import { printReceipt } from '../receipt.js';

const initials = (name) => name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const stepOf = (p) => (p.unit === 'kg' ? 0.5 : 1);

export async function mount(root, ctx) {
  let products = await repo.listProducts();
  const categories = await repo.listCategories();
  let settings = ctx.settings;
  const cart = new Map();           // product_id → {qty, discount}
  let txDiscount = 0;
  let cat = '';
  let q = '';

  root.innerHTML = `
    <div class="page-head"><div><h1>Kasir</h1><p>Cari produk, scan barcode, atau pilih dari daftar.</p></div></div>
    <div class="pos">
      <section aria-label="Produk">
        <div class="toolbar"><div class="grow">${icon('scan-barcode')}<input class="input" id="q" type="search" placeholder="Cari nama / SKU, atau scan barcode lalu Enter" aria-label="Cari produk atau scan barcode" autocomplete="off"></div></div>
        <div class="chips" id="chips" role="group" aria-label="Kategori"></div>
        <div class="pos-grid" id="grid"></div>
      </section>
      <aside class="card cart" id="cart" aria-label="Keranjang">
        <div class="cart-head"><h2>Keranjang <span class="cart-badge" id="badge">0</span></h2>
          <div><button type="button" class="btn btn-ghost btn-sm" id="clear" disabled>Kosongkan</button><button type="button" class="icon-btn cart-close" id="close-cart" aria-label="Tutup keranjang">${icon('x')}</button></div></div>
        <div class="cart-items" id="items"></div>
        <div class="cart-foot">
          <div class="sum-row"><span>Subtotal</span><span class="v" id="sub">Rp0</span></div>
          <div class="sum-row"><label for="txd">Diskon transaksi</label><div class="prefix" style="width:150px"><span>Rp</span><input class="input num" id="txd" inputmode="numeric" value="0" aria-describedby="txd-err"></div></div>
          <div class="field-err" id="txd-err" role="alert"></div>
          <div class="sum-row total"><span>Total</span><span class="v" id="total">Rp0</span></div>
          <button class="btn btn-primary btn-lg btn-block" id="pay" type="button" disabled>${icon('banknote')}Bayar</button>
        </div>
      </aside>
    </div>
    <button type="button" class="cart-bar" id="cart-bar" hidden><span>${icon('shopping-bag')} <span id="bar-count">0</span> item</span><span class="t" id="bar-total">Rp0</span><span>Lihat keranjang</span></button>`;

  const byId = () => new Map(products.map((p) => [p.id, p]));
  const totals = () => {
    const map = byId();
    let sub = 0;
    cart.forEach((c, id) => { const p = map.get(id); if (p) sub += Math.round(p.price * c.qty) - (c.discount || 0); });
    const d = Math.min(Math.max(0, txDiscount), sub);
    return { sub, d, total: sub - d };
  };

  /* ---------- grid ---------- */
  function renderChips() {
    $('#chips', root).innerHTML = [{ id: '', name: 'Semua' }, ...categories].map((c) => `<button type="button" class="chip" data-cat="${c.id}" aria-pressed="${c.id === cat}">${esc(c.name)}</button>`).join('');
  }
  function renderGrid() {
    const term = q.trim().toLowerCase();
    const list = products.filter((p) => (!cat || p.category_id === cat) && (!term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term) || p.barcode.includes(term)));
    $('#grid', root).innerHTML = list.length
      ? list.map((p) => {
          const st = repo.stockStatus(p);
          const inCart = cart.get(p.id)?.qty || 0;
          return `<button type="button" class="pcard" data-id="${p.id}" ${p.stock <= 0 || inCart >= p.stock ? 'disabled' : ''} aria-label="${esc(p.name)}, ${rupiah(p.price)}, stok ${num(p.stock)} ${esc(p.unit)}">
            <div class="thumb" aria-hidden="true">${esc(initials(p.name))}</div><div class="pn">${esc(p.name)}</div>
            <div class="pp">${rupiah(p.price)}<span class="muted" style="font:500 12px var(--font-body)"> /${esc(p.unit)}</span></div>
            <div class="ps"><span>Stok ${num(p.stock)}</span>${st === 'habis' ? `<span class="badge b-bad">Habis</span>` : st === 'menipis' ? `<span class="badge b-warn">Menipis</span>` : inCart ? `<span class="badge b-info">${num(inCart)} di keranjang</span>` : ''}</div></button>`;
        }).join('')
      : `<div style="grid-column:1/-1">${emptyState({ img: 'empty-search', title: 'Produk tidak ditemukan', text: term ? `Tidak ada hasil untuk "${q}".` : 'Belum ada produk di kategori ini.' })}</div>`;
  }

  /* ---------- keranjang ---------- */
  function renderCart() {
    const map = byId();
    const lines = [...cart.entries()].filter(([id]) => map.has(id));
    const t = totals();
    const count = lines.length;
    $('#items', root).innerHTML = lines.length
      ? lines.map(([id, c]) => {
          const p = map.get(id);
          const gross = Math.round(p.price * c.qty);
          return `<div class="cart-line" data-id="${id}">
            <div class="l1"><div><div class="nm">${esc(p.name)}</div><div class="muted num">${rupiah(p.price)} / ${esc(p.unit)}</div></div>
              <button type="button" class="icon-btn" data-act="rm" aria-label="Hapus ${esc(p.name)} dari keranjang">${icon('trash-2')}</button></div>
            <div class="l2"><div class="stepper"><button type="button" data-act="dec" aria-label="Kurangi ${esc(p.name)}">${icon('minus', 'ico-sm')}</button>
              <input data-act="qty" type="number" inputmode="decimal" min="0" step="${stepOf(p)}" value="${c.qty}" aria-label="Jumlah ${esc(p.name)} (${esc(p.unit)})">
              <button type="button" data-act="inc" aria-label="Tambah ${esc(p.name)}">${icon('plus', 'ico-sm')}</button></div>
              <b class="num">${rupiah(gross - (c.discount || 0))}</b></div>
            <label class="line-disc">Diskon item Rp <input data-act="disc" inputmode="numeric" value="${c.discount || 0}" aria-label="Diskon ${esc(p.name)} dalam rupiah"></label></div>`;
        }).join('')
      : emptyState({ img: 'empty-transactions', title: 'Keranjang kosong', text: 'Pilih produk untuk mulai transaksi.' });
    $('#sub', root).textContent = rupiah(t.sub);
    $('#total', root).textContent = rupiah(t.total);
    const badge = $('#badge', root);
    badge.textContent = count;
    $('#clear', root).disabled = !count;
    $('#pay', root).disabled = !count || t.total <= 0 && false;
    $('#cart-bar', root).hidden = !count;
    $('#bar-count', root).textContent = count;
    $('#bar-total', root).textContent = rupiah(t.total);
  }
  const bump = () => { const b = $('#badge', root); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); };
  const refresh = () => { renderGrid(); renderCart(); };

  function add(p, qty = stepOf(p) === 0.5 ? 1 : 1) {
    const cur = cart.get(p.id)?.qty || 0;
    if (cur + qty > p.stock) { toast(`Stok ${p.name} hanya ${num(p.stock)} ${p.unit}.`, 'warning'); return; }
    cart.set(p.id, { qty: r3(cur + qty), discount: cart.get(p.id)?.discount || 0 });
    refresh(); bump();
  }

  /* ---------- event ---------- */
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (chip) { cat = chip.dataset.cat; renderChips(); renderGrid(); return; }
    const card = e.target.closest('.pcard');
    if (card) { add(products.find((p) => p.id === card.dataset.id)); return; }
    const line = e.target.closest('.cart-line');
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (line && act) {
      const id = line.dataset.id, p = products.find((x) => x.id === id), c = cart.get(id);
      if (act === 'rm') cart.delete(id);
      if (act === 'inc') { if (c.qty + stepOf(p) > p.stock) toast(`Stok ${p.name} hanya ${num(p.stock)} ${p.unit}.`, 'warning'); else c.qty = r3(c.qty + stepOf(p)); }
      if (act === 'dec') { c.qty = r3(c.qty - stepOf(p)); if (c.qty <= 0) cart.delete(id); }
      refresh();
    }
  });
  root.addEventListener('change', (e) => {
    const line = e.target.closest('.cart-line');
    if (!line) return;
    const id = line.dataset.id, p = products.find((x) => x.id === id), c = cart.get(id);
    if (e.target.dataset.act === 'qty') {
      let v = r3(Number(e.target.value));
      if (!(v > 0)) cart.delete(id);
      else { if (v > p.stock) { toast(`Stok ${p.name} hanya ${num(p.stock)} ${p.unit}.`, 'warning'); v = p.stock; } c.qty = v; }
    }
    if (e.target.dataset.act === 'disc') {
      const gross = Math.round(p.price * c.qty);
      let v = Math.round(Number(String(e.target.value).replace(/\D/g, '')) || 0);
      if (v > gross) { toast('Diskon tidak boleh melebihi harga item.', 'warning'); v = gross; }
      c.discount = v;
    }
    refresh();
  });
  $('#q', root).addEventListener('input', (e) => { q = e.target.value; renderGrid(); });
  $('#q', root).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const term = q.trim();
    if (!term) return;
    const exact = products.find((p) => p.barcode === term || p.sku.toLowerCase() === term.toLowerCase());
    const matches = products.filter((p) => p.name.toLowerCase().includes(term.toLowerCase()));
    const hit = exact || (matches.length === 1 ? matches[0] : null);
    if (hit) { add(hit); q = ''; e.target.value = ''; renderGrid(); }
    else toast(matches.length ? 'Beberapa produk cocok, pilih salah satu.' : 'Barcode atau produk tidak ditemukan.', 'warning');
  });
  $('#txd', root).addEventListener('change', (e) => {
    const sub = totals().sub;
    let v = Math.round(Number(String(e.target.value).replace(/\D/g, '')) || 0);
    $('#txd-err', root).textContent = v > sub ? 'Diskon tidak boleh melebihi subtotal.' : '';
    txDiscount = Math.min(v, sub);
    e.target.value = txDiscount;
    renderCart();
  });
  $('#clear', root).addEventListener('click', () => { cart.clear(); txDiscount = 0; $('#txd', root).value = 0; refresh(); });
  $('#cart-bar', root).addEventListener('click', () => { $('#cart', root).classList.add('is-open'); });
  $('#close-cart', root).addEventListener('click', () => { $('#cart', root).classList.remove('is-open'); });
  $('#pay', root).addEventListener('click', () => openPayment());

  /* ---------- pembayaran ---------- */
  function openPayment() {
    const t = totals();
    const operationId = uuid();                       // satu ID per percobaan checkout → klik ganda tidak menggandakan transaksi
    const sugg = [...new Set([t.total, ...[5000, 10000, 20000, 50000, 100000].map((u) => Math.ceil(t.total / u) * u)])].filter((v) => v >= t.total).slice(0, 4);
    const dlg = openDialog(`
      <form class="dlg-body" id="pf" novalidate>
        <div class="dlg-head"><h2 class="dlg-title">Pembayaran</h2><button type="button" class="icon-btn" data-close aria-label="Tutup">${icon('x')}</button></div>
        <div class="pay-total"><div class="muted">Total tagihan</div><div class="big">${rupiah(t.total)}</div></div>
        <div class="pay-grid">
          <div class="pay-row"><label for="p-cash">Tunai</label><div><div class="prefix"><span>Rp</span><input class="input num" id="p-cash" inputmode="numeric" autocomplete="off" value=""></div>
            <div class="quick">${sugg.map((v, i) => `<button type="button" class="btn btn-ghost btn-sm" data-quick="${v}">${i === 0 ? 'Uang pas' : rupiah(v)}</button>`).join('')}</div></div></div>
          <div class="pay-row"><label for="p-transfer">Transfer</label><div class="prefix"><span>Rp</span><input class="input num" id="p-transfer" inputmode="numeric" autocomplete="off"></div></div>
          <div class="pay-row"><label for="p-qris">QRIS manual</label><div class="prefix"><span>Rp</span><input class="input num" id="p-qris" inputmode="numeric" autocomplete="off"></div></div>
        </div>
        <p class="field-hint">Isi lebih dari satu metode untuk pembayaran campuran. Pembayaran harus lunas; kembalian hanya dari tunai.</p>
        <div class="field"><label for="p-cust">Pelanggan (opsional)</label><input class="input" id="p-cust" maxlength="60" autocomplete="off"></div>
        <div class="change-box" id="chg" aria-live="polite"><span id="chg-l">Kembalian</span><span class="v" id="chg-v">Rp0</span></div>
        <div class="form-error" id="perr" role="alert" hidden></div>
        <div class="dlg-actions"><button type="button" class="btn btn-ghost" data-close>Batal</button><button type="submit" class="btn btn-primary btn-lg" id="confirm" disabled>Selesaikan transaksi</button></div>
      </form>`, { label: 'Pembayaran' });
    const val = (id) => Math.round(Number(String($(id, dlg).value).replace(/\D/g, '')) || 0);
    const calc = () => {
      const cash = val('#p-cash'), tr = val('#p-transfer'), qr = val('#p-qris');
      const paid = cash + tr + qr, diff = paid - t.total;
      const ok = paid >= t.total && diff <= cash;
      const box = $('#chg', dlg);
      box.classList.toggle('short', paid < t.total);
      $('#chg-l', dlg).textContent = paid < t.total ? 'Kurang' : 'Kembalian';
      $('#chg-v', dlg).textContent = rupiah(Math.abs(diff));
      $('#confirm', dlg).disabled = !ok;
      return { cash, tr, qr, ok };
    };
    $$('#p-cash,#p-transfer,#p-qris', dlg).forEach((i) => i.addEventListener('input', calc));
    $$('[data-quick]', dlg).forEach((b) => b.addEventListener('click', () => { $('#p-cash', dlg).value = b.dataset.quick; calc(); }));
    $('#p-cash', dlg).focus();
    calc();
    let busy = false;
    $('#pf', dlg).addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      const btn = $('#confirm', dlg);
      btn.classList.add('is-loading'); btn.disabled = true;
      const { cash, tr, qr } = calc();
      try {
        const sale = await repo.createSale({
          items: [...cart.entries()].map(([product_id, c]) => ({ product_id, qty: c.qty, discount: c.discount })),
          discount: t.d, payments: [{ method: 'cash', amount: cash }, { method: 'transfer', amount: tr }, { method: 'qris', amount: qr }],
          customer_name: $('#p-cust', dlg).value, operationId,
        });
        sync.kick();
        products = await repo.listProducts();
        cart.clear(); txDiscount = 0; $('#txd', root).value = 0;
        $('#cart', root).classList.remove('is-open');
        refresh();
        showSuccess(dlg, sale);
      } catch (ex) {
        busy = false;
        btn.classList.remove('is-loading'); btn.disabled = false;
        const err = $('#perr', dlg);
        err.textContent = ex instanceof AppError ? ex.message : 'Transaksi gagal disimpan: ' + (ex.message || ex);
        err.hidden = false;
        if (ex instanceof AppError) { products = await repo.listProducts(); refresh(); }
      }
    });
  }

  function showSuccess(dlg, sale) {
    dlg.innerHTML = `<div class="dlg-body"><div class="success-box">
      <div class="success-ico">${icon('check')}</div>
      <h2 class="dlg-title">Transaksi berhasil</h2>
      <div class="muted">${esc(sale.number)}</div>
      <div class="num" style="font:800 28px var(--font-head)">${rupiah(sale.total)}</div>
      ${sale.change ? `<div>Kembalian <b class="num">${rupiah(sale.change)}</b></div>` : ''}
      <div id="sync-state" class="badge b-info">${icon('clock')}Tersimpan di perangkat — menunggu sinkronisasi</div></div>
      <div class="dlg-actions" style="justify-content:center"><button type="button" class="btn btn-ghost" id="print">${icon('printer')}Cetak nota</button><button type="button" class="btn btn-primary" data-close>Transaksi baru</button></div></div>`;
    $('#print', dlg).addEventListener('click', async () => printReceipt((await repo.listSales()).find((s) => s.id === sale.id) || sale, settings));
    // Teks status hanya berubah menjadi "cloud" setelah server benar-benar mengonfirmasi (PRD §14).
    const paint = async () => {
      const cur = (await repo.listSales()).find((s) => s.id === sale.id);
      const el = $('#sync-state', dlg);
      if (!el || !cur) return;
      if (cur.sync === 'synced') { el.className = 'badge b-ok'; el.innerHTML = icon('circle-check') + 'Tersimpan di cloud' + (cur.official_number ? ' · ' + esc(cur.official_number) : ''); }
      else if (cur.sync === 'conflict') { el.className = 'badge b-bad'; el.innerHTML = icon('triangle-alert') + 'Konflik — periksa di Pengaturan → Sinkronisasi'; }
    };
    sync.on('synced', paint);
    dlg.addEventListener('close', () => sync.off?.('synced', paint));
    paint();
  }

  renderChips();
  refresh();
  $('#q', root).focus();
}
