/* Data contoh toko sembako — hanya untuk mencoba aplikasi. Dibuat deterministik dan diberi source:'seed'.
   Hapus lewat Pengaturan → Data → "Kosongkan semua data". Stok contoh direkonsiliasi dari mutasi, bukan ditulis langsung. */
import * as db from './db.js';
import { ALL_STORES } from './db.js';
import { uuid, r3, addDays, todayKey } from './util.js';
import { computeSale, saleCashMovements, PAYMENT_ACCOUNT } from './repo.js';

const CATS = ['Sembako', 'Minuman', 'Makanan Ringan', 'Kebutuhan Rumah', 'Perawatan'];
// [sku, nama, kategori, satuan, modal, jual, stok minimum, stok sekarang]
const PRODUCTS = [
  ['SMB-001', 'Beras Premium 5 kg', 0, 'pak', 62000, 68000, 8, 24],
  ['SMB-002', 'Beras Medium (curah)', 0, 'kg', 12500, 14000, 20, 80],
  ['SMB-003', 'Gula Pasir (curah)', 0, 'kg', 15500, 17500, 15, 40],
  ['SMB-004', 'Minyak Goreng 1 L', 0, 'pcs', 16500, 18500, 12, 30],
  ['SMB-005', 'Telur Ayam', 0, 'kg', 26000, 29000, 10, 18],
  ['SMB-006', 'Tepung Terigu 1 kg', 0, 'pcs', 11000, 12500, 10, 22],
  ['SMB-007', 'Garam Dapur 250 g', 0, 'pcs', 2800, 3500, 10, 35],
  ['SMB-008', 'Mi Instan Goreng', 0, 'pcs', 2900, 3500, 40, 120],
  ['SMB-009', 'Kecap Manis 135 ml', 0, 'pcs', 6500, 8000, 10, 26],
  ['SMB-010', 'Kopi Bubuk 200 g', 0, 'pcs', 14000, 16500, 8, 5],
  ['MNM-001', 'Air Mineral 600 ml', 1, 'botol', 2200, 3000, 24, 96],
  ['MNM-002', 'Teh Celup 25 pcs', 1, 'kotak', 5200, 6500, 10, 28],
  ['MNM-003', 'Susu UHT Cokelat 200 ml', 1, 'pcs', 4800, 6000, 12, 3],
  ['MNM-004', 'Sirup Rasa Jeruk 450 ml', 1, 'botol', 13500, 16000, 6, 0],
  ['SNK-001', 'Keripik Singkong', 2, 'bungkus', 6500, 8500, 10, 24],
  ['SNK-002', 'Biskuit Kelapa', 2, 'bungkus', 7000, 9000, 10, 17],
  ['SNK-003', 'Wafer Cokelat', 2, 'pcs', 1800, 2500, 20, 60],
  ['RMH-001', 'Sabun Cuci Piring 400 ml', 3, 'pcs', 9500, 11500, 8, 15],
  ['RMH-002', 'Deterjen Bubuk 800 g', 3, 'pcs', 17500, 20500, 8, 12],
  ['RMH-003', 'Tisu Gulung', 3, 'pak', 7500, 9500, 8, 4],
  ['PRW-001', 'Sabun Mandi Batang', 4, 'pcs', 3200, 4500, 15, 44],
  ['PRW-002', 'Sampo Sachet', 4, 'pcs', 450, 800, 50, 200],
  ['PRW-003', 'Pasta Gigi 75 g', 4, 'pcs', 8200, 10000, 8, 20],
];
const EXPENSES = [[-12, 'Listrik', 340000], [-9, 'Transportasi', 45000], [-6, 'Perlengkapan', 78000], [-3, 'Air', 65000], [-1, 'Transportasi', 38000]];

function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const DAYS = 14;
const at = (key, h, m) => new Date(`${key}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`).toISOString();

export async function clearAll({ keepQueue = false } = {}) {
  const keep = keepQueue ? ['queue'] : [];
  await db.tx(ALL_STORES, async (t) => { for (const s of ALL_STORES) if (!keep.includes(s)) await t.clear(s); });
}

export async function seedDemo(settings) {
  const rand = rng(20261125);
  const today = todayKey();
  const cats = CATS.map((name) => ({ id: uuid(), name, created_at: at(addDays(today, -DAYS), 7, 0) }));
  const products = PRODUCTS.map(([sku, name, c, unit, cost, price, min, target], i) => ({
    id: uuid(), sku, barcode: '899000000' + String(1000 + i), name, category_id: cats[c].id, unit, cost, price, min_stock: min,
    stock: 0, target, status: 'active', created_at: at(addDays(today, -DAYS), 7, 0), updated_at: at(addDays(today, -DAYS), 7, 0),
  }));
  // 1) simulasikan penjualan dengan stok tak terbatas untuk tahu berapa stok awal yang dibutuhkan
  const plan = [];
  const sold = new Map();
  for (let d = -DAYS + 1; d <= 0; d++) {
    const key = addDays(today, d);
    const n = 6 + Math.floor(rand() * 8);
    const hours = Array.from({ length: n }, () => 7 + Math.floor(rand() * 13)).sort((a, b) => a - b);
    hours.forEach((h) => {
      const lines = [];
      const count = 1 + Math.floor(rand() * 4);
      const picked = new Set();
      for (let i = 0; i < count; i++) {
        const p = products[Math.floor(Math.pow(rand(), 1.6) * products.length)];
        if (picked.has(p.id)) continue;
        picked.add(p.id);
        const frac = p.unit === 'kg';
        const qty = frac ? [0.5, 1, 1.5, 2][Math.floor(rand() * 4)] : 1 + Math.floor(rand() * 3);
        lines.push({ product_id: p.id, qty });
        sold.set(p.id, r3((sold.get(p.id) || 0) + qty));
      }
      const m = rand();
      plan.push({ key, h, min: Math.floor(rand() * 60), lines, method: m < 0.72 ? 'cash' : m < 0.88 ? 'qris' : 'transfer' });
    });
  }
  // 2) stok awal = stok sekarang + yang terjual; semua stok berubah lewat mutasi
  const openAt = at(addDays(today, -DAYS), 7, 0);
  const movements = [];
  products.forEach((p) => {
    p.stock = r3(p.target + (sold.get(p.id) || 0));
    if (p.stock > 0) movements.push({ id: uuid(), product_id: p.id, type: 'initial', qty: p.stock, before: 0, after: p.stock, reference_type: 'product', reference_id: p.id, note: 'Stok awal', created_at: openAt });
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const sales = [], cashMoves = [], expenses = [];
  const counters = {};
  for (const s of plan) {
    const createdAt = at(s.key, s.h, s.min);
    const calc = computeSale(s.lines, { payments: [{ method: 'cash', amount: 10000000 }] }, byId);   // hanya untuk mengetahui total
    // pelanggan membayar pas, atau tunai dibulatkan ke atas
    const payAmount = s.method === 'cash' ? Math.ceil(calc.total / 5000) * 5000 : calc.total;
    const final = computeSale(s.lines, { payments: [{ method: s.method, amount: payAmount }] }, byId);
    counters[s.key] = (counters[s.key] || 0) + 1;
    const sale = {
      id: uuid(), operation_id: uuid(), number: `INV-${s.key.replace(/-/g, '')}-${String(counters[s.key]).padStart(4, '0')}`,
      official_number: `INV-${s.key.replace(/-/g, '')}-${String(counters[s.key]).padStart(4, '0')}`, created_at: createdAt, status: 'completed',
      sync: 'synced', source: 'seed', customer_name: '', items: final.lines, subtotal: final.subtotal, discount: 0, total: final.total,
      payments: final.payments, paid: final.paid, change: final.change,
    };
    for (const l of final.lines) {
      const p = byId.get(l.product_id), before = p.stock;
      p.stock = r3(p.stock - l.qty);
      movements.push({ id: uuid(), product_id: p.id, type: 'sale', qty: -l.qty, before, after: p.stock, reference_type: 'sale', reference_id: sale.id, note: sale.number, created_at: createdAt });
    }
    cashMoves.push(...saleCashMovements(sale, createdAt));
    sales.push(sale);
  }
  EXPENSES.forEach(([off, category, amount]) => {
    const key = addDays(today, off);
    const e = { id: uuid(), date: key, category, amount, account_id: 'acc-cash', note: 'Contoh', created_at: at(key, 18, 0), sync: 'synced', source: 'seed' };
    expenses.push(e);
    cashMoves.push({ id: uuid(), account_id: 'acc-cash', direction: 'out', amount, type: 'expense', reference_id: e.id, created_at: e.created_at });
  });
  const accounts = [
    { id: 'acc-cash', name: 'Kas Tunai', type: 'cash', opening_balance: 1000000 },
    { id: 'acc-bank', name: 'Rekening Bank', type: 'bank', opening_balance: 0 },
    { id: 'acc-qris', name: 'QRIS', type: 'qris', opening_balance: 0 },
  ];
  const cloud = { key: 'state', applied: {}, stock: Object.fromEntries(products.map((p) => [p.id, p.stock])), seq: {}, products: {} };
  products.forEach((p) => { delete p.target; cloud.products[p.id] = { ...p }; });
  await db.tx(ALL_STORES, async (t) => {
    for (const c of cats) await t.put('categories', c);
    for (const p of products) await t.put('products', p);
    for (const m of movements) await t.put('stockMovements', m);
    for (const s of sales) await t.put('sales', s);
    for (const e of expenses) await t.put('expenses', e);
    for (const a of accounts) await t.put('cashAccounts', a);
    for (const c of cashMoves) await t.put('cashMovements', c);
    await t.put('cloud', cloud);
    await t.put('meta', { key: 'demo', value: true });
  });
  return { products: products.length, sales: sales.length };
}

/* Toko kosong: hanya akun kas dan kategori dasar. */
export async function seedEmpty() {
  await db.tx(ALL_STORES, async (t) => {
    [['acc-cash', 'Kas Tunai', 'cash'], ['acc-bank', 'Rekening Bank', 'bank'], ['acc-qris', 'QRIS', 'qris']].forEach(([id, name, type]) =>
      t.put('cashAccounts', { id, name, type, opening_balance: 0 }));
    await t.put('cloud', { key: 'state', applied: {}, stock: {}, seq: {}, products: {} });
  });
}

export { PAYMENT_ACCOUNT };
