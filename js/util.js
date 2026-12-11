/* Format, escape, toast, dialog. Tidak bergantung pada modul lain selain icons. */
import { icon } from './icons.js';

export const TZ = 'Asia/Jakarta';

export class AppError extends Error {}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const rupiah = (n) => 'Rp' + Math.round(n || 0).toLocaleString('id-ID');
export const num = (n, max = 3) => Number(n || 0).toLocaleString('id-ID', { maximumFractionDigits: max });
export const r3 = (n) => Math.round(n * 1000) / 1000;

const dtf = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const df = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
export const fmtDateTime = (iso) => dtf.format(new Date(iso)).replace(',', '');
export const fmtDate = (iso) => df.format(new Date(iso));

/* Kunci hari YYYY-MM-DD dalam zona Asia/Jakarta. */
export const dayKey = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ });
export const todayKey = () => dayKey(new Date().toISOString());
export const addDays = (key, n) => {
  const d = new Date(key + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayLabel = (key) => {
  const [, m, d] = key.split('-');
  return Number(d) + '/' + Number(m);
};

export const uuid = () => crypto.randomUUID();
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Toast ---------- */
export function toast(message, kind = 'success') {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast toast-' + kind;
  el.setAttribute('role', kind === 'danger' ? 'alert' : 'status');
  el.innerHTML = icon(kind === 'danger' ? 'circle-alert' : kind === 'warning' ? 'triangle-alert' : 'circle-check') + '<span>' + esc(message) + '</span>';
  host.appendChild(el);
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), reducedMotion() ? 0 : 220);
  }, 4200);
}

/* ---------- Dialog ---------- */
/* Membuka <dialog> modal. Mengembalikan elemen; tutup dengan dlg.close(). */
export function openDialog(html, { cls = '', label = '' } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = 'dlg ' + cls;
  if (label) dlg.setAttribute('aria-label', label);
  dlg.innerHTML = html;
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dlg.close(); });
  dlg.showModal();
  return dlg;
}

/* Konfirmasi untuk aksi yang berdampak (stok, pembatalan, hapus, reset). Resolve true/false. */
export function confirmDialog({ title, body, confirmLabel = 'Lanjutkan', danger = false }) {
  return new Promise((resolve) => {
    const dlg = openDialog(
      `<form method="dialog" class="dlg-body">
        <h2 class="dlg-title">${esc(title)}</h2>
        <div class="dlg-text">${body}</div>
        <div class="dlg-actions">
          <button type="button" class="btn btn-ghost" data-close>Batal</button>
          <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" value="ok">${esc(confirmLabel)}</button>
        </div>
      </form>`,
      { cls: 'dlg-sm', label: title }
    );
    let ok = false;
    $('form', dlg).addEventListener('submit', () => { ok = true; });
    dlg.addEventListener('close', () => resolve(ok));
  });
}

/* Hitung naik singkat (maks. 500 ms). Dipakai hanya saat dashboard pertama kali dimuat. */
export function countUp(el, to, format) {
  if (reducedMotion() || !isFinite(to) || Math.abs(to) < 2) { el.textContent = format(to); return; }
  const start = performance.now();
  const dur = 450;
  const tick = (now) => {
    const p = Math.min(1, (now - start) / dur);
    el.textContent = format(to * (1 - Math.pow(1 - p, 3)));
    if (p < 1) requestAnimationFrame(tick); else el.textContent = format(to);
  };
  requestAnimationFrame(tick);
}

export function emptyState({ img, title, text, action }) {
  return `<div class="empty">
    <img src="assets/illustrations/${img}.svg" alt="" width="200" height="160">
    <h3>${esc(title)}</h3><p>${esc(text)}</p>${action || ''}
  </div>`;
}

export function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function downloadFile(name, content, type = 'text/csv;charset=utf-8') {
  const blob = new Blob(['﻿' + content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
