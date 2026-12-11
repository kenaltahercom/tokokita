# TokoKita

Aplikasi manajemen toko (PWA) sesuai `docs/PRD.md` v1.2: kasir, stok, nota, pengeluaran, dan sinkronisasi offline.
Tanpa build step: HTML + CSS + JavaScript modul. Data lokal di IndexedDB; Google Sheets lewat Apps Script untuk mode produksi.

## Menjalankan (mode demo)

```bash
python3 -m http.server 8080      # atau server statis apa pun
# buka http://localhost:8080
```

Service worker hanya aktif di `https://` atau `localhost`. Buka lewat server, bukan `file://`.
Saat pertama dibuka, buat akun pemilik lalu pilih "data contoh" atau "toko kosong".
Mode demo memakai server tiruan di perangkat (idempotensi, cek stok, konflik) agar alur sinkronisasi bisa dicoba tanpa Google.

## Isi proyek

| Folder | Fungsi |
|---|---|
| `js/repo.js` | Satu-satunya pintu data. Ganti lapisan ini bila pindah ke SQL (PRD §18) |
| `js/sync.js`, `js/remote.js` | Antrean offline, retry, adapter `sim` dan `http` |
| `js/pages/` | Dashboard, Kasir, Barang, Stok, Transaksi, Pembelian (pemasok + utang), Pengeluaran, Pengaturan |
| `sw.js` | App shell offline. Naikkan `VERSION` setiap mengubah file yang di-cache |
| `backend/apps-script/Code.gs` | Backend Google Sheets (LockService, idempotensi, batch write) |
| `functions/api/` | Proxy Cloudflare Pages: `/api/login`, `/api/sync` |

## Mode produksi (Google Sheets)

1. Buat Google Spreadsheet privat kosong. Salin ID-nya.
2. Buka script.google.com, proyek baru, tempel `backend/apps-script/Code.gs`.
3. Project Settings → Script properties: `SHARED_SECRET` (acak, panjang) dan `SPREADSHEET_ID`. Opsional `BACKUP_FOLDER_ID`.
4. Deploy → Web app, Execute as: Me, akses: Anyone. Salin URL `/exec` (rahasiakan).
5. Pasang trigger waktu harian untuk `backupToDrive`.
6. Hubungkan repo ini ke Cloudflare Pages (tanpa build command, output directory `/`). Isi di Settings → Variables and Secrets:
   - `GAS_URL`, `GAS_SECRET` (= `SHARED_SECRET`), `SESSION_SECRET` (acak)
   - `OWNER_USER`, `OWNER_SALT` (hex), `OWNER_HASH` (hex PBKDF2-SHA256, 150000 iterasi)
   - opsional KV `RATE` untuk pembatasan login
7. Buat `OWNER_SALT` dan `OWNER_HASH`:
   ```bash
   node -e "const c=require('crypto');const s=c.randomBytes(16);console.log('SALT',s.toString('hex'));console.log('HASH',c.pbkdf2Sync(process.argv[1],s,150000,32,'sha256').toString('hex'))" 'KATA-SANDI-ANDA'
   ```
8. Di aplikasi: Pengaturan → Sinkronisasi → mode "Produksi". Mulai dari toko kosong; data contoh tidak ada di server.

Jangan commit secret ke Git. Semua nilai di atas hanya di Script Properties dan environment Cloudflare.

## Belum teruji / batasan yang diketahui

- Backend Apps Script dan fungsi Cloudflare **belum dijalankan terhadap Google dan Cloudflare sungguhan**; hanya diperiksa sintaksnya. Uji dengan spreadsheet kosong sebelum dipakai.
- Cakupan operasi sinkron: produk, penjualan, pembatalan, penyesuaian stok, pengeluaran, pemasok, pembelian, dan pembayaran utang. Pelanggan, piutang, retur (penjualan/pembelian), pembatalan pembelian, status draft pembelian, transfer antar akun, dan laporan PDF belum ada (sisa fase 4–5 PRD).
- Restore backup belum ada di aplikasi (PRD §13). Saat ini hanya ekspor JSON lokal dan salinan spreadsheet ke Drive.
- Foto produk (Drive) dan impor CSV belum ada.
- Kata sandi mode demo hanya melindungi tampilan di perangkat. Keamanan sesungguhnya ada di sesi server (mode produksi).
- Kapasitas Google Sheets belum diukur; PRD melarang menjanjikan angka sebelum uji beban.
