/* Onboarding toko baru (sekali) dan login pemilik. */
import * as auth from '../auth.js';
import { saveSettings } from '../repo.js';
import { seedDemo, seedEmpty } from '../seed.js';
import { icon } from '../icons.js';
import { $, esc } from '../util.js';

function layout(inner, art) {
  return `<div class="auth">
    <section class="auth-art"><img src="assets/illustrations/${art}.svg" alt="" width="260" height="208">
      <h2>Kelola toko dari satu tempat</h2><p>Kasir, stok, dan keuangan tetap berjalan walau koneksi terputus.</p></section>
    <section class="auth-form"><div class="auth-card">${inner}</div></section></div>`;
}

const pwField = (id, label, autocomplete) => `
  <div class="field"><label for="${id}">${label}</label>
    <div class="input-group"><input class="input" id="${id}" name="${id}" type="password" autocomplete="${autocomplete}" required>
      <button type="button" class="icon-btn" data-toggle="${id}" aria-label="Tampilkan kata sandi" aria-pressed="false">${icon('eye')}</button></div></div>`;

function bindToggle(root) {
  root.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const input = root.querySelector('#' + b.dataset.toggle);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.setAttribute('aria-pressed', String(show));
    b.setAttribute('aria-label', show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi');
    b.innerHTML = icon(show ? 'eye-off' : 'eye');
  }));
}

export async function renderAuth(root, { onDone }) {
  const firstRun = !(await auth.hasOwner());
  if (firstRun) {
    root.innerHTML = layout(`
      <div><h1>Selamat datang di TokoKita</h1><p class="muted">Buat akun pemilik untuk toko ini. Hanya ada satu akun pemilik.</p></div>
      <form id="f" class="stack" novalidate>
        <div class="field"><label for="store">Nama toko</label><input class="input" id="store" required maxlength="60" placeholder="Contoh: Toko Berkah"></div>
        <div class="field"><label for="user">Nama pengguna</label><input class="input" id="user" autocomplete="username" required maxlength="40"></div>
        ${pwField('pw', 'Kata sandi', 'new-password')}
        <p class="field-hint">Minimal 8 karakter. Di mode demo lokal, kata sandi hanya melindungi tampilan di perangkat ini.</p>
        <label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" id="demo" checked style="margin-top:3px;width:18px;height:18px">
          <span><b>Isi dengan data contoh</b><br><span class="muted">Produk, penjualan, dan pengeluaran contoh untuk mencoba aplikasi. Bisa dikosongkan kapan saja di Pengaturan → Data.</span></span></label>
        <div class="form-error" id="err" role="alert" hidden></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Buat akun & mulai</button>
      </form>`, 'store-welcome');
  } else {
    root.innerHTML = layout(`
      <div><h1>Masuk ke TokoKita</h1><p class="muted">Gunakan akun pemilik toko.</p></div>
      <form id="f" class="stack" novalidate>
        <div class="field"><label for="user">Nama pengguna</label><input class="input" id="user" autocomplete="username" required></div>
        ${pwField('pw', 'Kata sandi', 'current-password')}
        <div class="form-error" id="err" role="alert" hidden></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Masuk</button>
      </form>
      <p class="field-hint">Lupa kata sandi? Pemulihan dilakukan lewat backend (lihat backend/README.md). Data lokal dan antrean tetap aman.</p>`, 'store-welcome');
  }
  bindToggle(root);
  const f = $('#f', root), err = $('#err', root);
  $('#user', root).focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const btn = $('button[type=submit]', f);
    btn.classList.add('is-loading'); btn.disabled = true;
    try {
      if (firstRun) {
        const store = $('#store', root).value.trim();
        if (!store) throw new Error('Nama toko wajib diisi.');
        await auth.createOwner($('#user', root).value, $('#pw', root).value);
        if ($('#demo', root).checked) await seedDemo(); else await seedEmpty();
        await saveSettings({ storeName: store });
      } else {
        await auth.login($('#user', root).value, $('#pw', root).value);
      }
      location.hash = '#/dashboard';
      onDone();
    } catch (ex) {
      err.textContent = ex.message || String(ex);
      err.hidden = false;
      btn.classList.remove('is-loading'); btn.disabled = false;
    }
  });
}
