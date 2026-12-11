/* Shell aplikasi: boot → (onboarding | login | aplikasi), router hash, sidebar/drawer, badge status sinkron. */
import * as db from './db.js';
import * as auth from './auth.js';
import * as sync from './sync.js';
import { getSettings, pendingCount } from './repo.js';
import { icon } from './icons.js';
import { $, $$, esc, toast } from './util.js';
import { renderAuth } from './pages/auth.js';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', mobile: true },
  { id: 'kasir', label: 'Kasir', icon: 'shopping-cart', mobile: true },
  { id: 'barang', label: 'Barang', icon: 'package', mobile: true },
  { id: 'transaksi', label: 'Transaksi', icon: 'receipt', mobile: true },
  { id: 'stok', label: 'Stok', icon: 'boxes' },
  { id: 'pembelian', label: 'Pembelian', icon: 'shopping-bag' },
  { id: 'pengeluaran', label: 'Pengeluaran', icon: 'wallet' },
  { id: 'pengaturan', label: 'Pengaturan', icon: 'settings' },
];
const PAGES = {
  dashboard: () => import('./pages/dashboard.js'),
  kasir: () => import('./pages/pos.js'),
  barang: () => import('./pages/products.js'),
  transaksi: () => import('./pages/transactions.js'),
  stok: () => import('./pages/stock.js'),
  pembelian: () => import('./pages/purchases.js'),
  pengeluaran: () => import('./pages/expenses.js'),
  pengaturan: () => import('./pages/settings.js'),
};

const app = $('#app');
let cleanup = null;
let settings = null;
let navToken = 0;
let syncListenersBound = false;

function parseHash() {
  const [path, query = ''] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?');
  return { id: PAGES[path] ? path : 'dashboard', params: new URLSearchParams(query) };
}

function shellHTML() {
  const link = (n) => `<a href="#/${n.id}" data-nav="${n.id}">${icon(n.icon)}<span class="lbl">${n.label}</span></a>`;
  return `
  <div class="shell" id="shell">
    <aside class="sidebar" id="sidebar" aria-label="Menu utama">
      <a class="brand" href="#/dashboard" aria-label="TokoKita, ke dashboard">
        <img src="assets/brand/tokokita-mark.svg" alt="" width="38" height="38">
        <span class="brand-text"><span class="brand-name">TokoKita</span><br><span class="brand-store" id="brand-store">${esc(settings.storeName)}</span></span>
      </a>
      <nav class="nav">${NAV.map(link).join('')}</nav>
      <div class="side-foot">
        <button type="button" id="collapse-btn" aria-label="Ciutkan menu" aria-expanded="true">${icon('chevrons-left')}<span class="lbl">Ciutkan</span></button>
        <button type="button" id="logout-btn">${icon('log-out')}<span class="lbl">Keluar</span></button>
      </div>
    </aside>
    <div class="drawer-backdrop" id="backdrop"></div>
    <div class="main">
      <header class="topbar">
        <button type="button" class="icon-btn" id="menu-btn" aria-label="Buka menu" style="display:none">${icon('menu')}</button>
        <div class="crumbs" id="crumbs"></div>
        <form class="top-search" id="top-search" role="search">${icon('search')}<input class="input" type="search" id="top-q" placeholder="Cari barang…" aria-label="Cari barang"></form>
        <div class="top-actions">
          <button type="button" class="sync-pill" id="sync-pill" aria-live="polite"></button>
        </div>
      </header>
      <main class="content" id="view" tabindex="-1"></main>
    </div>
    <nav class="bottom-nav" aria-label="Navigasi bawah">
      ${NAV.filter((n) => n.mobile).map((n) => `<a href="#/${n.id}" data-nav="${n.id}">${icon(n.icon)}<span>${n.label}</span></a>`).join('')}
      <button type="button" id="more-btn" aria-label="Menu lainnya">${icon('ellipsis')}<span>Lainnya</span></button>
    </nav>
  </div>`;
}

async function route() {
  const token = ++navToken;
  const { id, params } = parseHash();
  if (cleanup) { try { cleanup(); } catch (_) { /* abaikan */ } cleanup = null; }
  $$('[data-nav]').forEach((a) => (a.dataset.nav === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const nav = NAV.find((n) => n.id === id);
  $('#crumbs').innerHTML = `<span>${esc(settings.storeName)} /</span> ${nav.label}`;
  document.title = `${nav.label} — TokoKita`;
  closeDrawer();
  const view = $('#view');
  view.innerHTML = '<div class="stack"><div class="skeleton" style="height:28px;width:40%"></div><div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:220px"></div></div>';
  try {
    const mod = await PAGES[id]();
    if (token !== navToken) return;
    view.innerHTML = '';
    view.style.animation = 'none'; void view.offsetWidth; view.style.animation = '';
    cleanup = (await mod.mount(view, { params, settings, refreshShell })) || null;
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="callout bad">${icon('circle-alert')}<div><b>Halaman gagal dimuat.</b><br>${esc(e.message || e)}</div></div>`;
  }
}

async function refreshShell() {
  settings = await getSettings();
  const el = $('#brand-store');
  if (el) el.textContent = settings.storeName;
}

/* ---------- status sinkron (teks + ikon, tidak hanya warna — PRD §12.8) ---------- */
async function paintSync() {
  const pill = $('#sync-pill');
  if (!pill) return;
  const s = await sync.status();
  let cls = '', ico = 'cloud-check', text = 'Online', title = 'Online — semua data tersinkron', spin = false;
  const waiting = s.pending + s.syncingOps;
  if (!s.online) { cls = 'st-offline'; ico = 'wifi-off'; text = waiting ? `Offline — data lokal · ${waiting} menunggu` : 'Offline — data lokal'; title = 'Tidak ada koneksi. Transaksi tersimpan di perangkat.'; }
  else if (s.conflict) { cls = 'st-bad'; ico = 'triangle-alert'; text = `${s.conflict} konflik — Periksa`; title = 'Ada data yang perlu diperiksa pemilik'; }
  else if (s.failed) { cls = 'st-bad'; ico = 'circle-alert'; text = `${s.failed} gagal — Coba lagi`; title = 'Sinkronisasi gagal'; }
  else if (s.syncing || s.syncingOps) { cls = 'st-pending'; ico = 'refresh-cw'; text = 'Menyinkronkan'; spin = true; title = 'Sedang menyinkronkan'; }
  else if (waiting) { cls = 'st-pending'; ico = 'refresh-cw'; text = `${waiting} menunggu`; title = 'Menunggu sinkronisasi'; }
  else text = 'Online · tersinkron';
  pill.className = 'sync-pill ' + cls + (spin ? ' is-spinning' : '') + (waiting ? ' has-count' : '');
  pill.title = title;
  pill.setAttribute('aria-label', title + ': ' + text);
  pill.innerHTML = icon(ico) + '<span class="lbl-text">' + esc(text) + '</span>';
  pill.dataset.state = !s.online ? 'offline' : s.conflict ? 'conflict' : s.failed ? 'failed' : spin ? 'syncing' : waiting ? 'pending' : 'synced';
}

function openDrawer() { $('#shell').classList.add('drawer-open'); $('#sidebar a')?.focus(); }
function closeDrawer() { $('#shell')?.classList.remove('drawer-open'); }

function bindShell() {
  const shell = $('#shell');
  try { if (localStorage.getItem('tk.collapsed') === '1') shell.classList.add('is-collapsed'); } catch (_) { /* abaikan */ }
  const cb = $('#collapse-btn');
  cb.addEventListener('click', () => {
    const c = shell.classList.toggle('is-collapsed');
    cb.setAttribute('aria-expanded', String(!c));
    try { localStorage.setItem('tk.collapsed', c ? '1' : '0'); } catch (_) { /* abaikan */ }
  });
  $('#logout-btn').addEventListener('click', async () => {
    const pending = await pendingCount();
    auth.logout();
    toast(pending ? `Keluar. ${pending} transaksi tetap tersimpan di perangkat.` : 'Anda sudah keluar.', 'success');
    boot();
  });
  $('#more-btn').addEventListener('click', openDrawer);
  $('#backdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
  $('#top-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('#top-q').value.trim();
    location.hash = '#/barang' + (q ? '?q=' + encodeURIComponent(q) : '');
  });
  $('#sync-pill').addEventListener('click', async () => {
    const s = await sync.status();
    if (s.conflict || s.failed) location.hash = '#/pengaturan?tab=sync';
    else if (s.online) { sync.run({ force: true }); toast('Menyinkronkan…', 'success'); }
    else toast('Sedang offline. Data tersimpan di perangkat dan dikirim saat koneksi pulih.', 'warning');
  });
  if (!syncListenersBound) {
    sync.on('status', paintSync);
    window.addEventListener('online', paintSync);
    window.addEventListener('offline', paintSync);
    syncListenersBound = true;
  }
  paintSync();
}

async function boot() {
  await db.open();
  settings = await getSettings();
  if (!(await auth.hasOwner()) || !auth.isLoggedIn()) {
    renderAuth(app, { onDone: boot });
    return;
  }
  app.innerHTML = shellHTML();
  bindShell();
  const mq = window.matchMedia('(max-width: 900px)');
  const toggleMenuBtn = () => { $('#menu-btn').style.display = mq.matches ? '' : 'none'; };
  $('#menu-btn').addEventListener('click', openDrawer);
  mq.addEventListener('change', toggleMenuBtn); toggleMenuBtn();
  await route();
  if (!bootDone) { bootDone = true; window.addEventListener('hashchange', route); await sync.init(); }
}
let bootDone = false;

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker gagal:', e));
}
boot();
