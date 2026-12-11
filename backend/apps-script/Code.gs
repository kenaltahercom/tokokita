/**
 * TokoKita — backend Google Apps Script (PRD §5, §6, §11).
 * Hanya komponen ini yang menulis ke spreadsheet. Dipanggil server-ke-server oleh proxy Cloudflare.
 *
 * Script Properties yang wajib diisi (Project Settings → Script properties):
 *   SHARED_SECRET  string acak panjang; sama dengan GAS_SECRET di proxy
 *   SPREADSHEET_ID ID spreadsheet privat
 *   (opsional) BACKUP_FOLDER_ID  folder Drive untuk backup
 *
 * Deploy: Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone
 * (URL-nya rahasia dan tetap dilindungi SHARED_SECRET; jangan ditaruh di frontend).
 */
var SCHEMA_VERSION = 1;
var HEADERS = {
  Products: ['id', 'sku', 'barcode', 'name', 'category_id', 'unit', 'cost', 'price', 'min_stock', 'status', 'created_at', 'updated_at'],
  Sales: ['id', 'number', 'official_number', 'status', 'customer_name', 'subtotal', 'discount', 'total', 'paid', 'change', 'created_at', 'device_id', 'source'],
  SaleItems: ['id', 'sale_id', 'product_id', 'name', 'unit', 'qty', 'price', 'cost', 'discount'],
  Payments: ['id', 'reference_type', 'reference_id', 'method', 'amount', 'created_at'],
  StockMovements: ['id', 'product_id', 'type', 'qty', 'reference_type', 'reference_id', 'note', 'created_at'],
  Suppliers: ['id', 'name', 'phone', 'address', 'note', 'created_at', 'updated_at'],
  Purchases: ['id', 'number', 'official_number', 'supplier_id', 'invoice', 'date', 'status', 'subtotal', 'discount', 'extra', 'total', 'paid', 'due_date', 'note', 'created_at', 'device_id'],
  PurchaseItems: ['id', 'purchase_id', 'product_id', 'name', 'unit', 'qty', 'unit_cost', 'subtotal'],
  Expenses: ['id', 'date', 'category', 'amount', 'account_id', 'note', 'created_at'],
  SyncLog: ['operation_id', 'device_id', 'operation_type', 'status', 'server_ref', 'reason', 'processed_at'],
  AuditLog: ['id', 'action', 'detail', 'created_at'],
  SchemaVersion: ['version', 'applied_at']
};

function doPost(e) {
  var props = PropertiesService.getScriptProperties();
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ status: 'error', reason: 'JSON tidak valid' }); }
  if (!body || body.secret !== props.getProperty('SHARED_SECRET')) return out_({ status: 'error', reason: 'unauthorized' });
  if (!body.operation || !body.operation.id || !body.operation.operation_type) return out_({ status: 'error', reason: 'operasi tidak lengkap' });

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return out_({ status: 'busy', reason: 'Server sibuk, coba lagi' });   // proxy → 503 → klien mencoba ulang
  try {
    var ss = SpreadsheetApp.openById(props.getProperty('SPREADSHEET_ID'));
    ensureSchema_(ss);
    return out_(apply_(ss, body.operation));
  } catch (err) {
    return out_({ status: 'error', reason: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function out_(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

function ensureSchema_(ss) {
  Object.keys(HEADERS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
      if (name === 'SchemaVersion') sh.appendRow([SCHEMA_VERSION, new Date().toISOString()]);
    }
  });
}

/** Baca seluruh tab sebagai array objek (batch read, satu panggilan per tab). */
function rows_(ss, name) {
  var sh = ss.getSheetByName(name), n = sh.getLastRow();
  if (n < 2) return [];
  var h = HEADERS[name];
  return sh.getRange(2, 1, n - 1, h.length).getValues().map(function (r, i) {
    var o = { _row: i + 2 }; h.forEach(function (k, j) { o[k] = r[j]; }); return o;
  });
}
/** Tambah banyak baris sekaligus (satu setValues). */
function append_(ss, name, objs) {
  if (!objs.length) return;
  var sh = ss.getSheetByName(name), h = HEADERS[name];
  var data = objs.map(function (o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); });
  sh.getRange(sh.getLastRow() + 1, 1, data.length, h.length).setValues(data);
}
function stockOf_(ss, productId) {
  return rows_(ss, 'StockMovements').reduce(function (s, m) { return m.product_id === productId ? s + Number(m.qty) : s; }, 0);
}
function round3_(n) { return Math.round(n * 1000) / 1000; }

function apply_(ss, op) {
  // Idempotensi: operation_id yang sudah 'ok' tidak diproses ulang (PRD §11.4 langkah 4).
  var done = rows_(ss, 'SyncLog').filter(function (r) { return r.operation_id === op.id && r.status === 'ok'; })[0];
  if (done) return { status: 'duplicate', server_ref: done.server_ref || undefined };

  var res = handle_(ss, op);
  if (res.status === 'ok') {
    append_(ss, 'SyncLog', [{ operation_id: op.id, device_id: op.device_id, operation_type: op.operation_type, status: 'ok', server_ref: res.server_ref || '', reason: '', processed_at: new Date().toISOString() }]);
  } else {
    // Konflik dicatat tetapi tidak menghalangi percobaan ulang setelah pemilik memeriksa.
    append_(ss, 'SyncLog', [{ operation_id: op.id, device_id: op.device_id, operation_type: op.operation_type, status: res.status, server_ref: '', reason: res.reason || '', processed_at: new Date().toISOString() }]);
  }
  return res;
}

function handle_(ss, op) {
  var p = op.payload, now = new Date().toISOString();
  switch (op.operation_type) {
    case 'product.upsert': {
      var existing = rows_(ss, 'Products').filter(function (r) { return r.id === p.id; })[0];
      var row = { id: p.id, sku: p.sku, barcode: p.barcode, name: p.name, category_id: p.category_id, unit: p.unit, cost: p.cost, price: p.price, min_stock: p.min_stock, status: p.status, created_at: p.created_at, updated_at: p.updated_at };
      if (existing) {
        var sh = ss.getSheetByName('Products'), h = HEADERS.Products;
        sh.getRange(existing._row, 1, 1, h.length).setValues([h.map(function (k) { return row[k] === undefined ? '' : row[k]; })]);
      } else {
        append_(ss, 'Products', [row]);
        if (Number(p.stock) > 0) append_(ss, 'StockMovements', [{ id: Utilities.getUuid(), product_id: p.id, type: 'initial', qty: p.stock, reference_type: 'product', reference_id: p.id, note: 'Stok awal', created_at: now }]);
      }
      return { status: 'ok' };
    }
    case 'sale.create': {
      for (var i = 0; i < p.items.length; i++) {
        var l = p.items[i], have = stockOf_(ss, l.product_id);
        if (have < l.qty) return { status: 'conflict', reason: 'Stok server untuk ' + l.name + ' tidak cukup (sisa ' + round3_(have) + ').' };
      }
      var day = Utilities.formatDate(new Date(p.created_at), 'Asia/Jakarta', 'yyyyMMdd');
      var prefix = (p.number || 'TK').split('-')[0];
      var count = rows_(ss, 'Sales').filter(function (r) { return String(r.official_number).indexOf(prefix + '-' + day) === 0; }).length + 1;
      var official = prefix + '-' + day + '-' + ('0000' + count).slice(-4);
      append_(ss, 'Sales', [{ id: p.id, number: p.number, official_number: official, status: 'completed', customer_name: p.customer_name, subtotal: p.subtotal, discount: p.discount, total: p.total, paid: p.paid, change: p.change, created_at: p.created_at, device_id: op.device_id, source: 'pos' }]);
      append_(ss, 'SaleItems', p.items.map(function (l) { return { id: Utilities.getUuid(), sale_id: p.id, product_id: l.product_id, name: l.name, unit: l.unit, qty: l.qty, price: l.price, cost: l.cost, discount: l.discount || 0 }; }));
      append_(ss, 'Payments', (p.payments || []).map(function (x) { return { id: Utilities.getUuid(), reference_type: 'sale', reference_id: p.id, method: x.method, amount: x.amount, created_at: p.created_at }; }));
      append_(ss, 'StockMovements', p.items.map(function (l) { return { id: Utilities.getUuid(), product_id: l.product_id, type: 'sale', qty: -l.qty, reference_type: 'sale', reference_id: p.id, note: official, created_at: now }; }));
      return { status: 'ok', server_ref: official };
    }
    case 'sale.void': {
      var sale = rows_(ss, 'Sales').filter(function (r) { return r.id === p.sale_id; })[0];
      if (!sale) return { status: 'ok' };   // penjualan asli belum pernah tercatat di server → tidak ada yang dibalik
      if (sale.status === 'void') return { status: 'ok' };
      var items = rows_(ss, 'SaleItems').filter(function (r) { return r.sale_id === p.sale_id; });
      append_(ss, 'StockMovements', items.map(function (l) { return { id: Utilities.getUuid(), product_id: l.product_id, type: 'sale_void', qty: l.qty, reference_type: 'sale', reference_id: p.sale_id, note: p.reason || 'Pembatalan', created_at: now }; }));
      ss.getSheetByName('Sales').getRange(sale._row, HEADERS.Sales.indexOf('status') + 1).setValue('void');
      append_(ss, 'AuditLog', [{ id: Utilities.getUuid(), action: 'sale.void', detail: JSON.stringify({ sale_id: p.sale_id, reason: p.reason }), created_at: now }]);
      return { status: 'ok' };
    }
    case 'stock.adjust': {
      var next = round3_(stockOf_(ss, p.product_id) + p.delta);
      if (next < 0) return { status: 'conflict', reason: 'Penyesuaian akan membuat stok server negatif.' };
      append_(ss, 'StockMovements', [{ id: p.movement_id || Utilities.getUuid(), product_id: p.product_id, type: p.type || 'adjustment', qty: p.delta, reference_type: 'adjustment', reference_id: p.movement_id || '', note: p.note, created_at: p.created_at || now }]);
      append_(ss, 'AuditLog', [{ id: Utilities.getUuid(), action: 'stock.adjust', detail: JSON.stringify({ product_id: p.product_id, before: p.before, after: p.after, note: p.note }), created_at: now }]);
      return { status: 'ok' };
    }
    case 'supplier.upsert': {
      var sup = rows_(ss, 'Suppliers').filter(function (r) { return r.id === p.id; })[0];
      var srow = { id: p.id, name: p.name, phone: p.phone, address: p.address, note: p.note, created_at: p.created_at, updated_at: p.updated_at };
      if (sup) { var ssh = ss.getSheetByName('Suppliers'), sh2 = HEADERS.Suppliers; ssh.getRange(sup._row, 1, 1, sh2.length).setValues([sh2.map(function (k) { return srow[k] === undefined ? '' : srow[k]; })]); }
      else append_(ss, 'Suppliers', [srow]);
      return { status: 'ok' };
    }
    case 'purchase.create': {
      var pday = Utilities.formatDate(new Date(p.created_at), 'Asia/Jakarta', 'yyyyMMdd');
      var pcount = rows_(ss, 'Purchases').filter(function (r) { return String(r.official_number).indexOf('PB-' + pday) === 0; }).length + 1;
      var pref = 'PB-' + pday + '-' + ('0000' + pcount).slice(-4);
      append_(ss, 'Purchases', [{ id: p.id, number: p.number, official_number: pref, supplier_id: p.supplier_id, invoice: p.invoice, date: p.date, status: 'received', subtotal: p.subtotal, discount: p.discount, extra: p.extra, total: p.total, paid: p.paid, due_date: p.due_date, note: p.note, created_at: p.created_at, device_id: op.device_id }]);
      append_(ss, 'PurchaseItems', p.items.map(function (l) { return { id: Utilities.getUuid(), purchase_id: p.id, product_id: l.product_id, name: l.name, unit: l.unit, qty: l.qty, unit_cost: l.unit_cost, subtotal: l.subtotal }; }));
      append_(ss, 'Payments', (p.payments || []).map(function (x) { return { id: x.id, reference_type: 'purchase', reference_id: p.id, method: x.account_id, amount: x.amount, created_at: x.created_at }; }));
      append_(ss, 'StockMovements', p.items.map(function (l) { return { id: Utilities.getUuid(), product_id: l.product_id, type: 'purchase', qty: l.qty, reference_type: 'purchase', reference_id: p.id, note: pref, created_at: now }; }));
      return { status: 'ok', server_ref: pref };
    }
    case 'purchase.pay': {
      var pur = rows_(ss, 'Purchases').filter(function (r) { return r.id === p.purchase_id; })[0];
      if (!pur) return { status: 'conflict', reason: 'Pembelian belum tercatat di server; sinkronkan pembelian lebih dulu.' };
      ss.getSheetByName('Purchases').getRange(pur._row, HEADERS.Purchases.indexOf('paid') + 1).setValue(Number(pur.paid) + Number(p.payment.amount));
      append_(ss, 'Payments', [{ id: p.payment.id, reference_type: 'purchase', reference_id: p.purchase_id, method: p.payment.account_id, amount: p.payment.amount, created_at: p.payment.created_at }]);
      return { status: 'ok' };
    }
    case 'expense.create':
      append_(ss, 'Expenses', [{ id: p.id, date: p.date, category: p.category, amount: p.amount, account_id: p.account_id, note: p.note, created_at: p.created_at }]);
      return { status: 'ok' };
    default:
      return { status: 'conflict', reason: 'Jenis operasi tidak dikenal: ' + op.operation_type };
  }
}

/** Backup harian: jalankan sekali secara manual, lalu pasang trigger waktu (Triggers → Add trigger). */
function backupToDrive() {
  var props = PropertiesService.getScriptProperties();
  var file = DriveApp.getFileById(props.getProperty('SPREADSHEET_ID'));
  var name = 'TokoKita-backup-' + Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  var folderId = props.getProperty('BACKUP_FOLDER_ID');
  if (folderId) file.makeCopy(name, DriveApp.getFolderById(folderId)); else file.makeCopy(name);
}
