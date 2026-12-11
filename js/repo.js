/* Repository: satu-satunya pintu baca/tulis data aplikasi. UI tidak menyentuh IndexedDB langsung.
   Sesuai PRD §18, lapisan ini yang diganti bila sumber data pindah dari Google Sheets ke SQL.
   Setiap tulis = satu transaksi atomik: entitas + mutasi stok + mutasi kas + antrean sinkron + audit. */
import * as db from './db.js';
import { AppError, uuid, r3, num, dayKey } from './util.js';

const WRITE_STORES = ['meta', 'products', 'sales', 'stockMovements', 'expenses', 'cashAccounts', 'cashMovements', 'queue', 'auditLog', 'categories', 'suppliers', 'purchases'];
export const PAYMENT_ACCOUNT = { cash: 'acc-cash', transfer: 'acc-bank', qris: 'acc-qris' };
export const PAYMENT_LABEL = { cash: 'Tunai', transfer: 'Transfer', qris: 'QRIS' };
export const EXPENSE_CATEGORIES = ['Listrik', 'Air', 'Sewa', 'Gaji', 'Transportasi', 'Perlengkapan', 'Perawatan', 'Lainnya'];

/* ---------- meta & perangkat ---------- */
export const getMeta = async (key, fallback = null) => (await db.get('meta', key))?.value ?? fallback;
export const setMeta = (key, value) => db.put('meta', { key, value });

export async function deviceId() {
  let id = await getMeta('device_id');
  if (!id) { id = uuid(); await setMeta('device_id', id); }
  return id;
}

/* ---------- helper dalam transaksi ---------- */
async function enqueue(t, type, payload, device) {
  const op = {
    id: uuid(), device_id: device, created_at: new Date().toISOString(), operation_type: type,
    payload, sync_status: 'pending', retry_count: 0, last_error: null, result: null,
  };
  await t.put('queue', op);
  return op;
}
const audit = (t, action, detail) =>
  t.put('auditLog', { id: uuid(), created_at: new Date().toISOString(), action, detail });

async function nextCounter(t, key) {
  const row = (await t.get('meta', key)) || { key, value: 0 };
  row.value += 1;
  await t.put('meta', row);
  return row.value;
}

export const stockStatus = (p) => (p.stock <= 0 ? 'habis' : p.stock <= p.min_stock ? 'menipis' : 'aman');

/* ---------- baca ---------- */
export const listProducts = async ({ archived = false } = {}) =>
  (await db.all('products')).filter((p) => (archived ? true : p.status === 'active')).sort((a, b) => a.name.localeCompare(b.name, 'id'));
export const getProduct = (id) => db.get('products', id);
export const listCategories = async () => (await db.all('categories')).sort((a, b) => a.name.localeCompare(b.name, 'id'));
export const listSales = async () => (await db.all('sales')).sort((a, b) => b.created_at.localeCompare(a.created_at));
export const listExpenses = async () => (await db.all('expenses')).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
export const listMovements = async () => (await db.all('stockMovements')).sort((a, b) => b.created_at.localeCompare(a.created_at));
export const listQueue = async () => (await db.all('queue')).sort((a, b) => a.created_at.localeCompare(b.created_at));
export const listSuppliers = async () => (await db.all('suppliers')).sort((a, b) => a.name.localeCompare(b.name, 'id'));
export const listPurchases = async () => (await db.all('purchases')).sort((a, b) => b.created_at.localeCompare(a.created_at));
export const purchaseDue = (p) => p.total - p.paid;
export const purchaseStatus = (p) => (p.status === 'void' ? 'void' : p.paid >= p.total ? 'lunas' : p.paid > 0 ? 'sebagian' : 'tempo');
export const listAudit = async () => (await db.all('auditLog')).sort((a, b) => b.created_at.localeCompare(a.created_at));

export async function listAccounts() {
  const [accs, moves] = await Promise.all([db.all('cashAccounts'), db.all('cashMovements')]);
  return accs.map((a) => ({
    ...a,
    balance: a.opening_balance + moves.filter((m) => m.account_id === a.id).reduce((s, m) => s + (m.direction === 'in' ? m.amount : -m.amount), 0),
  }));
}

/* ---------- penjualan ---------- */

/* Murni (tanpa I/O): validasi keranjang dan hitung total. Dipakai juga oleh seed. */
export function computeSale(items, { discount = 0, payments = [] }, byId) {
  if (!items.length) throw new AppError('Keranjang masih kosong.');
  const lines = [];
  let sub = 0;
  for (const it of items) {
    const p = byId.get(it.product_id);
    if (!p || p.status !== 'active') throw new AppError('Ada produk yang tidak tersedia lagi.');
    const qty = r3(Number(it.qty));
    if (!(qty > 0)) throw new AppError(`Jumlah ${p.name} harus lebih dari 0.`);
    if (p.stock < qty) throw new AppError(`Stok ${p.name} tidak cukup (sisa ${num(p.stock)} ${p.unit}).`);
    const gross = Math.round(p.price * qty);
    const d = Math.round(Number(it.discount) || 0);
    if (d < 0 || d > gross) throw new AppError(`Diskon ${p.name} tidak valid.`);
    lines.push({ product_id: p.id, sku: p.sku, name: p.name, unit: p.unit, qty, price: p.price, cost: p.cost, discount: d, subtotal: gross - d });
    sub += gross - d;
  }
  const td = Math.round(Number(discount) || 0);
  if (td < 0 || td > sub) throw new AppError('Diskon transaksi tidak valid.');
  const total = sub - td;
  const pays = payments.map((x) => ({ method: x.method, amount: Math.round(Number(x.amount) || 0) })).filter((x) => x.amount > 0);
  const paid = pays.reduce((s, x) => s + x.amount, 0);
  if (paid < total) throw new AppError('Pembayaran masih kurang.');
  const change = paid - total;
  const cash = pays.find((x) => x.method === 'cash')?.amount || 0;
  if (change > cash) throw new AppError('Kelebihan bayar hanya bisa dikembalikan dari pembayaran tunai.');
  return { lines, subtotal: sub, discount: td, total, payments: pays, paid, change };
}

export function saleCashMovements(sale, createdAt) {
  return sale.payments.map((p) => ({
    id: uuid(), account_id: PAYMENT_ACCOUNT[p.method], direction: 'in', type: 'sale', reference_id: sale.id, created_at: createdAt,
    amount: p.method === 'cash' ? p.amount - sale.change : p.amount,
  })).filter((m) => m.amount > 0);
}

/* operationId dipakai ulang bila tombol bayar ditekan dua kali → transaksi tidak ganda. */
export async function createSale({ items, discount, payments, customer_name = '', operationId }) {
  const device = await deviceId();
  return db.tx(WRITE_STORES, async (t) => {
    if (operationId) {
      const dup = (await t.all('sales')).find((s) => s.operation_id === operationId);
      if (dup) return dup;
    }
    const byId = new Map();
    for (const it of items) byId.set(it.product_id, await t.get('products', it.product_id));
    const calc = computeSale(items, { discount, payments }, byId);
    const now = new Date().toISOString();
    const seq = await nextCounter(t, 'saleSeq');
    const settings = (await t.get('meta', 'settings'))?.value || {};
    const sale = {
      id: uuid(), operation_id: operationId || uuid(),
      number: `${settings.receiptPrefix || 'TK'}-${device.slice(0, 4).toUpperCase()}-${dayKey(now).replace(/-/g, '')}-${String(seq).padStart(4, '0')}`,
      official_number: null, created_at: now, status: 'completed', sync: 'pending', source: 'pos', customer_name: customer_name.trim(),
      items: calc.lines, subtotal: calc.subtotal, discount: calc.discount, total: calc.total,
      payments: calc.payments, paid: calc.paid, change: calc.change,
    };
    for (const l of calc.lines) {
      const p = byId.get(l.product_id);
      const before = p.stock;
      p.stock = r3(p.stock - l.qty);
      p.updated_at = now;
      await t.put('products', p);
      await t.put('stockMovements', { id: uuid(), product_id: p.id, type: 'sale', qty: -l.qty, before, after: p.stock, reference_type: 'sale', reference_id: sale.id, note: sale.number, created_at: now });
    }
    for (const m of saleCashMovements(sale, now)) await t.put('cashMovements', m);
    await t.put('sales', sale);
    await enqueue(t, 'sale.create', sale, device);
    return sale;
  });
}

export async function voidSale(saleId, reason) {
  if (!reason?.trim()) throw new AppError('Alasan pembatalan wajib diisi.');
  const device = await deviceId();
  return db.tx(WRITE_STORES, async (t) => {
    const sale = await t.get('sales', saleId);
    if (!sale) throw new AppError('Transaksi tidak ditemukan.');
    if (sale.status === 'void') throw new AppError('Transaksi sudah dibatalkan.');
    const now = new Date().toISOString();
    for (const l of sale.items) {
      const p = await t.get('products', l.product_id);
      if (!p) continue;
      const before = p.stock;
      p.stock = r3(p.stock + l.qty);
      p.updated_at = now;
      await t.put('products', p);
      await t.put('stockMovements', { id: uuid(), product_id: p.id, type: 'sale_void', qty: l.qty, before, after: p.stock, reference_type: 'sale', reference_id: sale.id, note: 'Pembatalan ' + sale.number, created_at: now });
    }
    for (const m of saleCashMovements(sale, now)) await t.put('cashMovements', { ...m, id: uuid(), direction: 'out', type: 'sale_void' });
    sale.status = 'void';
    sale.void_reason = reason.trim();
    sale.voided_at = now;
    await t.put('sales', sale);
    await audit(t, 'sale.void', { sale: sale.number, reason: sale.void_reason });
    await enqueue(t, 'sale.void', { sale_id: sale.id, reason: sale.void_reason, created_at: now }, device);
    return sale;
  });
}

/* ---------- produk ---------- */
export async function saveProduct(form, { isNew }) {
  const device = await deviceId();
  const name = String(form.name || '').trim();
  if (!name) throw new AppError('Nama produk wajib diisi.');
  const price = Math.round(Number(form.price)), cost = Math.round(Number(form.cost));
  if (!(price >= 0) || !(cost >= 0)) throw new AppError('Harga tidak valid.');
  const minStock = Number(form.min_stock) || 0;
  return db.tx(WRITE_STORES, async (t) => {
    const all = await t.all('products');
    const sku = String(form.sku || '').trim();
    const barcode = String(form.barcode || '').trim();
    const other = all.filter((p) => p.id !== form.id);
    if (sku && other.some((p) => p.sku === sku)) throw new AppError(`SKU "${sku}" sudah dipakai produk lain.`);
    if (barcode && other.some((p) => p.barcode === barcode)) throw new AppError(`Barcode "${barcode}" sudah dipakai produk lain.`);
    const now = new Date().toISOString();
    let p;
    if (isNew) {
      const initial = r3(Number(form.stock) || 0);
      if (initial < 0) throw new AppError('Stok awal tidak boleh negatif.');
      p = { id: uuid(), stock: initial, created_at: now };
      if (initial > 0) await t.put('stockMovements', { id: uuid(), product_id: p.id, type: 'initial', qty: initial, before: 0, after: initial, reference_type: 'product', reference_id: p.id, note: 'Stok awal', created_at: now });
    } else {
      p = await t.get('products', form.id);
      if (!p) throw new AppError('Produk tidak ditemukan.');
    }
    Object.assign(p, { sku, barcode, name, category_id: form.category_id || '', unit: String(form.unit || 'pcs').trim() || 'pcs', price, cost, min_stock: minStock, status: form.status === 'archived' ? 'archived' : 'active', updated_at: now });
    await t.put('products', p);
    await audit(t, isNew ? 'product.create' : 'product.update', { sku: p.sku, name: p.name });
    await enqueue(t, 'product.upsert', { ...p }, device);
    return p;
  });
}

export async function saveCategory({ id, name }) {
  name = String(name || '').trim();
  if (!name) throw new AppError('Nama kategori wajib diisi.');
  return db.tx(['categories'], async (t) => {
    const all = await t.all('categories');
    if (all.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) throw new AppError('Kategori sudah ada.');
    const c = id ? await t.get('categories', id) : { id: uuid(), created_at: new Date().toISOString() };
    c.name = name;
    await t.put('categories', c);
    return c;
  });
}

/* ---------- stok ---------- */
/* mode: 'add' | 'sub' | 'count' (stok opname: qty = hasil hitung fisik). */
export async function adjustStock({ product_id, mode, qty, note }) {
  const device = await deviceId();
  qty = Number(qty);
  if (!(qty >= 0) || (mode !== 'count' && !(qty > 0))) throw new AppError('Jumlah tidak valid.');
  if (!note?.trim()) throw new AppError('Catatan alasan wajib diisi.');
  return db.tx(WRITE_STORES, async (t) => {
    const p = await t.get('products', product_id);
    if (!p) throw new AppError('Produk tidak ditemukan.');
    const before = p.stock;
    const after = mode === 'add' ? r3(before + qty) : mode === 'sub' ? r3(before - qty) : r3(qty);
    if (after < 0) throw new AppError('Stok tidak boleh negatif.');
    const delta = r3(after - before);
    if (delta === 0) throw new AppError('Tidak ada perubahan stok.');
    const now = new Date().toISOString();
    p.stock = after;
    p.updated_at = now;
    await t.put('products', p);
    const mv = { id: uuid(), product_id, type: mode === 'count' ? 'opname' : 'adjustment', qty: delta, before, after, reference_type: 'adjustment', reference_id: null, note: note.trim(), created_at: now };
    mv.reference_id = mv.id;
    await t.put('stockMovements', mv);
    await audit(t, 'stock.adjust', { product: p.name, before, after, note: mv.note });
    await enqueue(t, 'stock.adjust', { product_id, delta, before, after, type: mv.type, note: mv.note, movement_id: mv.id, created_at: now }, device);
    return mv;
  });
}

/* ---------- pengeluaran ---------- */
export async function addExpense({ date, category, amount, account_id, note }) {
  const device = await deviceId();
  amount = Math.round(Number(amount));
  if (!(amount > 0)) throw new AppError('Nominal harus lebih dari 0.');
  if (!date) throw new AppError('Tanggal wajib diisi.');
  if (!EXPENSE_CATEGORIES.includes(category)) throw new AppError('Pilih kategori biaya.');
  return db.tx(WRITE_STORES, async (t) => {
    const now = new Date().toISOString();
    const e = { id: uuid(), date, category, amount, account_id: account_id || 'acc-cash', note: (note || '').trim(), created_at: now, sync: 'pending', source: 'manual' };
    await t.put('expenses', e);
    await t.put('cashMovements', { id: uuid(), account_id: e.account_id, direction: 'out', amount, type: 'expense', reference_id: e.id, created_at: now });
    await enqueue(t, 'expense.create', e, device);
    return e;
  });
}

/* ---------- pengaturan, akun ---------- */
export const DEFAULT_SETTINGS = {
  storeName: 'Toko Kita', address: '', phone: '', hours: '07.00–21.00',
  receiptPrefix: 'TK', paper: '58', receiptFooter: 'Terima kasih sudah berbelanja!', defaultMinStock: 5,
};
export const getSettings = async () => ({ ...DEFAULT_SETTINGS, ...(await getMeta('settings', {})) });
export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  next.receiptPrefix = String(next.receiptPrefix || 'TK').trim().toUpperCase().slice(0, 6) || 'TK';
  await setMeta('settings', next);
  return next;
}

/* Hapus seluruh data lokal kecuali antrean yang belum sinkron (PRD §11.5: pending tidak boleh hilang). */
export async function pendingCount() {
  return (await listQueue()).filter((o) => o.sync_status !== 'synced').length;
}

/* ---------- pemasok & pembelian ---------- */
export async function saveSupplier({ id, name, phone, address, note }) {
  const device = await deviceId();
  name = String(name || '').trim();
  if (!name) throw new AppError('Nama pemasok wajib diisi.');
  return db.tx(WRITE_STORES, async (t) => {
    const dup = (await t.all('suppliers')).find((s) => s.id !== id && s.name.toLowerCase() === name.toLowerCase());
    if (dup) throw new AppError(`Pemasok "${name}" sudah ada.`);
    const now = new Date().toISOString();
    const s = id ? await t.get('suppliers', id) : { id: uuid(), created_at: now };
    if (!s) throw new AppError('Pemasok tidak ditemukan.');
    Object.assign(s, { name, phone: String(phone || '').trim(), address: String(address || '').trim(), note: String(note || '').trim(), updated_at: now });
    await t.put('suppliers', s);
    await enqueue(t, 'supplier.upsert', { ...s }, device);
    return s;
  });
}

/* Murni: hitung total pembelian dan HPP rata-rata tertimbang bergerak (PRD §10). */
export function movingAverageCost(stock, cost, qty, unitCost) {
  const base = Math.max(0, stock);
  const total = base + qty;
  return total > 0 ? Math.round((base * cost + qty * unitCost) / total) : unitCost;
}

/* Pembelian langsung berstatus 'diterima': stok bertambah lewat mutasi, HPP dihitung ulang,
   pembayaran awal mengurangi saldo akun, sisanya menjadi utang pemasok. operationId mencegah ganda. */
export async function createPurchase({ supplier_id, invoice, date, items, discount = 0, extra = 0, paid = 0, account_id = 'acc-cash', due_date = '', note = '', operationId }) {
  const device = await deviceId();
  if (!supplier_id) throw new AppError('Pilih pemasok.');
  if (!items?.length) throw new AppError('Tambahkan minimal satu barang.');
  discount = Math.round(Number(discount) || 0); extra = Math.round(Number(extra) || 0); paid = Math.round(Number(paid) || 0);
  if (discount < 0 || extra < 0 || paid < 0) throw new AppError('Nominal tidak boleh negatif.');
  return db.tx(WRITE_STORES, async (t) => {
    if (operationId) { const dup = (await t.all('purchases')).find((x) => x.operation_id === operationId); if (dup) return dup; }
    const supplier = await t.get('suppliers', supplier_id);
    if (!supplier) throw new AppError('Pemasok tidak ditemukan.');
    const lines = []; let sub = 0; const prods = new Map();
    for (const it of items) {
      const p = prods.get(it.product_id) || (await t.get('products', it.product_id));
      if (!p) throw new AppError('Ada produk yang tidak ditemukan.');
      prods.set(p.id, p);
      const qty = r3(Number(it.qty)), unit_cost = Math.round(Number(it.unit_cost));
      if (!(qty > 0)) throw new AppError(`Jumlah ${p.name} harus lebih dari 0.`);
      if (!(unit_cost >= 0)) throw new AppError(`Harga beli ${p.name} tidak valid.`);
      const subtotal = Math.round(qty * unit_cost);
      lines.push({ product_id: p.id, name: p.name, unit: p.unit, qty, unit_cost, subtotal }); sub += subtotal;
    }
    if (discount > sub) throw new AppError('Diskon melebihi subtotal.');
    const total = sub - discount + extra;
    if (paid > total) throw new AppError('Pembayaran melebihi total pembelian.');
    const acc = await t.get('cashAccounts', account_id);
    if (paid > 0 && !acc) throw new AppError('Akun pembayaran tidak ditemukan.');
    const now = new Date().toISOString();
    const seq = await nextCounter(t, 'purchaseSeq');
    const purchase = {
      id: uuid(), operation_id: operationId || uuid(), number: `PB-${device.slice(0, 4).toUpperCase()}-${dayKey(now).replace(/-/g, '')}-${String(seq).padStart(4, '0')}`,
      official_number: null, supplier_id, supplier_name: supplier.name, invoice: String(invoice || '').trim(), date: date || dayKey(now),
      items: lines, subtotal: sub, discount, extra, total, paid, account_id, due_date: due_date || '', note: String(note || '').trim(),
      payments: paid > 0 ? [{ id: uuid(), amount: paid, account_id, created_at: now }] : [], status: 'received', sync: 'pending', created_at: now,
    };
    for (const l of lines) {
      const p = prods.get(l.product_id), before = p.stock;
      p.cost = movingAverageCost(before, p.cost, l.qty, l.unit_cost);
      p.stock = r3(before + l.qty); p.updated_at = now;
      await t.put('products', p);
      await t.put('stockMovements', { id: uuid(), product_id: p.id, type: 'purchase', qty: l.qty, before, after: p.stock, reference_type: 'purchase', reference_id: purchase.id, note: purchase.number, created_at: now });
    }
    if (paid > 0) await t.put('cashMovements', { id: uuid(), account_id, direction: 'out', amount: paid, type: 'purchase_payment', reference_id: purchase.id, created_at: now });
    await t.put('purchases', purchase);
    await audit(t, 'purchase.create', { number: purchase.number, supplier: supplier.name, total });
    await enqueue(t, 'purchase.create', purchase, device);
    return purchase;
  });
}

/* Pelunasan/cicilan utang. Bukan beban baru: hanya mengurangi saldo akun dan sisa utang. */
export async function payPurchase(purchaseId, { amount, account_id }) {
  const device = await deviceId();
  amount = Math.round(Number(amount));
  if (!(amount > 0)) throw new AppError('Nominal harus lebih dari 0.');
  return db.tx(WRITE_STORES, async (t) => {
    const p = await t.get('purchases', purchaseId);
    if (!p) throw new AppError('Pembelian tidak ditemukan.');
    const due = p.total - p.paid;
    if (amount > due) throw new AppError(`Nominal melebihi sisa utang (${due.toLocaleString('id-ID')}).`);
    if (!(await t.get('cashAccounts', account_id))) throw new AppError('Akun pembayaran tidak ditemukan.');
    const now = new Date().toISOString();
    const pay = { id: uuid(), amount, account_id, created_at: now };
    p.payments.push(pay); p.paid += amount;
    await t.put('purchases', p);
    await t.put('cashMovements', { id: uuid(), account_id, direction: 'out', amount, type: 'purchase_payment', reference_id: p.id, created_at: now });
    await audit(t, 'purchase.pay', { number: p.number, amount });
    await enqueue(t, 'purchase.pay', { purchase_id: p.id, payment: pay }, device);
    return p;
  });
}
