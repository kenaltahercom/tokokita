# PRODUCT REQUIREMENTS DOCUMENT (PRD)
# TOKOKITA — SMART STORE MANAGEMENT SYSTEM

**Versi:** 1.2  
**Status:** Ready for technical design  
**Perubahan utama:** Google Sheets ditetapkan sebagai penyimpanan data utama; aplikasi dirancang sebagai PWA dengan antrean offline.  
**Target:** Toko sembako, toko kelontong, dan toko retail kecil.  
**Model pengguna:** Satu akun pemilik untuk satu toko.

---

## 1. Ringkasan Produk

TokoKita adalah aplikasi manajemen toko berbasis web untuk membantu pemilik mengelola barang, stok, pembelian, penjualan, nota, pemasukan, pengeluaran, utang, piutang, dan laporan dalam satu tempat.

Sistem harus sederhana digunakan di komputer maupun ponsel, dapat dipasang sebagai PWA, dan menyediakan kemampuan transaksi offline terbatas. Data online utama disimpan dalam satu Google Spreadsheet privat milik pemilik toko.

**Prinsip produk:** mudah digunakan, biaya operasional rendah, pencatatan dapat diaudit, dan data offline tidak hilang saat jaringan terputus.

## 2. Keputusan Produk

1. Satu akun pemilik; tidak ada akun kasir/karyawan pada versi 1.
2. Satu toko dan satu lokasi operasional.
3. Google Sheets adalah penyimpanan data utama di cloud.
4. Google Apps Script menjalankan logika backend dan membaca/menulis spreadsheet.
5. Frontend adalah PWA yang di-host pada layanan static hosting.
6. IndexedDB menyimpan cache dan antrean transaksi offline.
7. Satu perangkat utama direkomendasikan untuk transaksi POS offline. Perangkat lain sebaiknya hanya melihat data atau tidak melakukan transaksi saat perangkat utama offline.
8. Google Drive digunakan untuk foto produk, bukti pembelian, serta file backup; spreadsheet hanya menyimpan ID atau tautan file.

## 3. Tujuan dan Bukan Tujuan

### Tujuan
- Mempermudah pengelolaan produk dan kategori.
- Mencatat pembelian dan barang masuk.
- Memproses penjualan melalui POS.
- Menghasilkan nota yang bisa dicetak.
- Memperbarui stok berdasarkan mutasi.
- Mencatat pemasukan, pengeluaran, utang, dan piutang.
- Menyajikan laporan yang berasal dari transaksi nyata.
- Memungkinkan pencatatan offline pada perangkat utama.
- Menekan kebutuhan hosting dan database berbayar.

### Bukan tujuan versi 1
- Multi-cabang atau multi-toko.
- Banyak akun pengguna dan pembagian peran.
- Sinkronisasi transaksi offline secara bersamaan dari banyak perangkat.
- Integrasi otomatis ke bank, payment gateway, atau verifikasi QRIS.
- Payroll, akuntansi perpajakan tingkat lanjut, dan marketplace.
- Menjadikan Google Sheets sebagai database untuk volume transaksi besar.

## 4. Target Pengguna

Pemilik toko sembako, kelontong, toko kebutuhan harian, makanan/minuman, dan retail kecil yang membutuhkan sistem sederhana serta terbiasa menggunakan spreadsheet.

Aplikasi harus memakai bahasa Indonesia, format Rupiah, zona waktu Asia/Jakarta, formulir ringkas, tombol yang jelas, dan tampilan responsif.

## 5. Arsitektur Teknis yang Direkomendasikan

```text
Browser / PWA
  ├─ UI: HTML, CSS, JavaScript modular
  ├─ Service Worker: cache app shell dan aset statis
  ├─ IndexedDB: cache data + antrean operasi offline
  └─ Request same-origin /api/*
          │
          ▼
Cloudflare Pages Functions / Worker
  ├─ API proxy dan validasi request
  ├─ Session/cookie aman
  └─ Secret backend disimpan sebagai environment secret
          │ server-to-server
          ▼
Google Apps Script Web App
  ├─ Autentikasi satu pemilik
  ├─ Validasi business rules
  ├─ LockService untuk serialisasi operasi tulis
  ├─ Idempotency check
  └─ Batch read/write ke spreadsheet
          │
          ├────────► Google Sheets (database utama)
          └────────► Google Drive (foto dan backup)
```

### Komponen

**Frontend PWA**
- Menyediakan dashboard, POS, formulir, laporan, dan pengaturan.
- Memakai Service Worker untuk menyimpan app shell dan aset statis.
- Memakai IndexedDB, bukan localStorage, untuk data terstruktur dan antrean transaksi.
- Mengirim request ke endpoint same-origin `/api/*`.

**Cloudflare Pages Functions / Worker**
- Menjadi gerbang API dari frontend.
- Meneruskan request dari browser ke Google Apps Script.
- Menyimpan secret koneksi backend di environment secret, bukan di JavaScript browser.
- Mengelola header, validasi request dasar, rate limiting, dan cookie/session sesuai implementasi.
- Tidak menyimpan database utama.

**Google Apps Script**
- Menjadi backend aplikasi dan satu-satunya komponen yang mengubah data spreadsheet.
- Menjalankan autentikasi, validasi transaksi, perhitungan stok/keuangan, dan sinkronisasi.
- Menggunakan `LockService.getScriptLock()` untuk mencegah dua proses tulis saling bertabrakan.
- Menggunakan operasi batch dan membaca rentang data seperlunya agar penggunaan kuota efisien.
- Menyimpan konfigurasi sensitif di Script Properties.

**Google Sheets**
- Menjadi sumber data cloud utama.
- Satu workbook privat dengan tab terpisah per entitas.
- Tidak dibagikan secara publik.
- Pengguna tidak disarankan mengubah baris database secara manual; perubahan dilakukan dari aplikasi agar validasi dan riwayat tetap konsisten.

**Google Drive**
- Menyimpan foto produk dan dokumen bukti.
- Menyimpan salinan backup spreadsheet/ekspor data.
- Spreadsheet mencatat file ID atau URL, bukan menyimpan gambar dalam sel.

> Catatan implementasi: frontend dan API proxy harus berada pada origin yang sama agar request browser tidak bergantung pada CORS lintas domain. URL Google Apps Script dan secret tidak boleh ditanam di kode frontend.

## 6. Ketentuan dan Batasan Google Sheets

Google Sheets dipilih untuk menghemat biaya, bukan karena setara dengan database relasional.

- Cocok untuk satu toko, satu pemilik, volume transaksi rendah sampai menengah, dan satu perangkat transaksi utama.
- Tidak menyediakan relasi foreign key, transaksi multi-tabel seperti SQL, atau query kompleks.
- Setiap baris harus mempunyai ID unik; jangan memakai nomor baris spreadsheet sebagai ID.
- Transaksi historis dan mutasi stok bersifat append-only; koreksi dilakukan dengan transaksi pembalik, bukan menghapus jejak.
- Backend harus mengunci proses tulis, memvalidasi stok, dan memeriksa IDempotensi sebelum menambahkan transaksi.
- Pembacaan data dilakukan per range/batch, bukan membaca seluruh workbook untuk setiap klik.
- Gunakan pagination di UI dan cache data referensi yang jarang berubah.
- Tetapkan batas operasional awal dan ukur performa sebelum menambah volume data.

**Batas pemakaian yang disarankan untuk versi demo/awal:** satu toko, satu pemilik, satu perangkat POS utama, transaksi harian wajar, dan dataset yang rutin diarsipkan. Angka kapasitas pasti ditetapkan setelah uji beban; jangan menjanjikan jumlah transaksi tertentu sebelum pengujian.

Google Apps Script memiliki kuota harian dan batas runtime; batas saat ini untuk eksekusi skrip adalah 6 menit per eksekusi dan Google menyatakan kuota dapat berubah. Sistem harus menangani kegagalan kuota dan tidak menghapus antrean lokal. Referensi: https://developers.google.com/apps-script/guides/services/quotas

`LockService` disediakan Google untuk mencegah beberapa eksekusi mengubah resource bersama secara bersamaan. Referensi: https://developers.google.com/apps-script/reference/lock/lock-service

## 7. Autentikasi dan Keamanan

- Hanya ada satu akun pemilik.
- Tidak ada pendaftaran publik.
- Password tidak boleh disimpan dalam teks biasa di spreadsheet.
- Simpan hash password dengan salt di konfigurasi backend yang terlindungi.
- Sesi dikelola backend dan dikirim melalui cookie Secure, HttpOnly, dan SameSite yang sesuai.
- Secret Apps Script hanya disimpan di environment secret proxy dan Script Properties.
- Google Spreadsheet dan folder Drive tetap privat untuk akun pemilik/backend.
- Terapkan rate limit login, CSRF protection sesuai pola cookie, validasi server-side, dan audit log.
- Logout mengakhiri sesi dan membersihkan state autentikasi lokal.
- Jangan pernah menaruh token Google, password, atau secret di source code frontend/GitHub.

## 8. Struktur Google Spreadsheet

Satu workbook utama dengan tab berikut. Nama tab dan kolom ditetapkan sebagai kontrak data; header tidak boleh diubah tanpa migrasi skema.

| Tab | Isi utama |
|---|---|
| `Settings` | Profil toko, format nota, zona waktu, konfigurasi |
| `Products` | SKU, barcode, nama, kategori, satuan, harga, stok minimum, status |
| `Categories` | ID dan nama kategori |
| `Units` | Satuan dasar dan satuan penjualan/pembelian |
| `UnitConversions` | Faktor konversi antar satuan |
| `Suppliers` | Data pemasok |
| `Customers` | Data pelanggan |
| `Purchases` | Header pembelian dan status penerimaan/pembayaran |
| `PurchaseItems` | Rincian produk pembelian |
| `Sales` | Header transaksi penjualan |
| `SaleItems` | Rincian item penjualan dan snapshot harga/HPP |
| `Payments` | Pembayaran penjualan/pembelian/piutang/utang |
| `StockMovements` | Ledger barang masuk/keluar dan referensinya |
| `StockCounts` | Stok opname dan selisih |
| `Expenses` | Pengeluaran toko |
| `CashAccounts` | Akun kas, bank, dan QRIS serta saldo pembuka |
| `CashMovements` | Mutasi saldo setiap akun kas |
| `Receivables` | Piutang pelanggan |
| `Payables` | Utang pemasok |
| `SalesReturns` | Header retur penjualan |
| `SalesReturnItems` | Rincian retur penjualan |
| `PurchaseReturns` | Header retur pembelian |
| `PurchaseReturnItems` | Rincian retur pembelian |
| `SyncLog` | Riwayat sinkronisasi dan hasil pemrosesan |
| `AuditLog` | Aktivitas penting dan koreksi |
| `SchemaVersion` | Versi struktur workbook |

### Standar kolom

Setiap tabel menyimpan `id` unik (UUID), `created_at`, `updated_at` jika relevan, `status`, dan `source`/`reference_id` sesuai jenis data. Waktu disimpan dalam format ISO 8601; tampilan memakai zona waktu Asia/Jakarta. Nominal Rupiah disimpan sebagai angka integer. Kuantitas mendukung pecahan sesuai satuan yang dipilih.

### Aturan data

- Master data (produk, kategori, pelanggan, pemasok) dapat diperbarui berdasarkan ID.
- Ledger transaksi, pembayaran, mutasi stok, dan audit tidak dihapus permanen.
- Pembatalan membuat catatan reversal/kompensasi.
- Snapshot harga jual dan HPP disimpan di `SaleItems` agar laporan lama tidak berubah ketika harga produk diedit.
- Saldo stok saat ini dapat disimpan sebagai cache/proyeksi, tetapi harus dapat direkonsiliasi dari `StockMovements`.
- Formula spreadsheet tidak menjadi sumber perhitungan keuangan utama; business rules dihitung di backend.

## 9. Modul Fungsional

### 9.1 Login dan Profil Pemilik
- Login email/username dan password.
- Tampilkan/sembunyikan password.
- Logout, ubah password, pemulihan akses.
- Satu akun pemilik dengan akses penuh.

### 9.2 Dashboard
- Penjualan hari ini dan periode terpilih.
- Jumlah transaksi.
- Pemasukan dan pengeluaran.
- Laba kotor dan estimasi laba bersih operasional.
- Jumlah produk, stok menipis, stok habis.
- Nilai persediaan.
- Produk terlaris dan transaksi terbaru.
- Grafik harian/mingguan/bulanan.
- Indikator Online/Offline dan jumlah antrean belum tersinkron.

### 9.3 Produk dan Kategori
- Tambah, edit, arsipkan, cari, filter, dan ekspor produk.
- SKU/barcode, nama, foto, kategori, satuan, harga modal, harga jual, stok minimum, dan status.
- Import CSV dengan validasi duplikasi SKU/barcode.
- Foto disimpan di Google Drive; sheet menyimpan file ID/URL.

### 9.4 Satuan dan Konversi
- Satuan dasar, pembelian, dan penjualan.
- Contoh 1 dus = 12 botol.
- Stok dihitung dalam satuan dasar.
- Konversi harus tervalidasi dan tidak boleh mengubah transaksi historis.

### 9.5 Stok
- Stok awal, barang masuk/keluar, penyesuaian, stok opname.
- Peringatan stok minimum dan barang kedaluwarsa.
- Riwayat mutasi berisi tanggal, produk, jenis mutasi, jumlah, stok sebelum/sesudah, referensi, dan catatan.
- Tidak boleh mengubah angka stok tanpa membuat mutasi.

### 9.6 Pembelian
- Nomor pembelian, tanggal, pemasok, faktur, item, satuan, jumlah, harga beli, diskon, biaya tambahan, total, pembayaran, dan status.
- Status draft, diterima, dibayar sebagian, lunas, atau dibatalkan.
- Stok bertambah saat barang dikonfirmasi diterima, bukan saat draft dibuat.
- Pembelian tempo membuat utang pemasok.
- Retur pemasok membuat mutasi stok dan koreksi utang/pembayaran.

### 9.7 POS / Kasir
- Cari dan scan barcode.
- Pilih kategori dan produk.
- Keranjang, ubah jumlah, hapus item.
- Diskon item/transaksi dengan validasi.
- Pelanggan opsional.
- Tunai, transfer, QRIS manual, dan pembayaran campuran.
- Hitung total, pembayaran, dan kembalian.
- Checkout harus idempotent.
- Simpan snapshot harga jual dan HPP pada saat transaksi.
- Stok turun melalui mutasi yang merujuk ke penjualan.

### 9.8 Nota dan Riwayat Penjualan
- Nomor nota unik, identitas toko, tanggal, item, harga, jumlah, diskon, total, pembayaran, uang diterima, kembalian.
- Cetak 58 mm/80 mm dan PDF.
- Cari transaksi, filter tanggal, lihat detail, cetak ulang.
- Transaksi batal/retur dicatat dengan reversal, bukan dihapus.
- Nota offline boleh memakai ID lokal yang unik; status dan nomor resmi ditampilkan setelah sinkronisasi sesuai kebijakan nomor transaksi.

### 9.9 Pelanggan dan Pemasok
- Data nama, kontak, alamat, catatan.
- Riwayat pembelian/penjualan dan saldo piutang/utang.
- Arsipkan data yang sudah dipakai transaksi; jangan menghapus histori relasi.

### 9.10 Keuangan
- Pemasukan, pengeluaran, kas tunai, rekening, QRIS, transfer antar akun.
- Kategori biaya: listrik, air, sewa, gaji, transportasi, perlengkapan, perawatan, dan lainnya.
- Pembayaran sebagian dan pelunasan utang/piutang.
- Transfer antar akun tidak dihitung sebagai pendapatan atau beban.
- Penjualan bukan laba; HPP dan biaya operasional harus diperhitungkan.

### 9.11 Utang dan Piutang
- Tagihan, tanggal, jatuh tempo, pembayaran sebagian, sisa, status, dan riwayat pelunasan.
- Pembayaran memperbarui saldo akun kas/bank dan saldo kewajiban/tagihan secara konsisten.

### 9.12 Retur dan Pembatalan
- Retur penjualan dan pembelian berdasarkan transaksi asli.
- Alasan, jumlah, kondisi barang, refund/koreksi tagihan.
- Barang retur hanya menambah stok jual jika dinyatakan layak jual.
- Semua pembatalan memiliki alasan, waktu, dan jejak audit.

### 9.13 Laporan
- Penjualan, pembelian, stok, mutasi, produk terlaris, pengeluaran, arus kas, HPP, laba kotor, estimasi laba bersih, utang, piutang.
- Filter tanggal dan ekspor CSV/PDF.
- Laporan offline diberi label “data lokal / terakhir sinkron”.

### 9.14 Pengaturan Toko
- Nama, logo, alamat, telepon, jam operasional.
- Prefix nota, format nota, metode pembayaran, satuan, stok minimum.
- Pengaturan backup, sinkronisasi, profil pemilik, dan password.

## 10. Aturan Perhitungan Keuangan

- Penjualan bersih = penjualan bruto - diskon - retur penjualan yang disetujui.
- HPP penjualan dihitung dengan metode rata-rata tertimbang bergerak dan disimpan sebagai snapshot per item saat transaksi.
- Laba kotor = penjualan bersih - HPP penjualan.
- Estimasi laba bersih operasional = laba kotor - beban operasional.
- Pembelian stok menjadi persediaan; tidak langsung dianggap sebagai beban operasional.
- Saldo kas, laba, nilai persediaan, dan omzet merupakan metrik berbeda.
- Pembayaran piutang bukan penjualan baru; hanya menambah saldo kas dan mengurangi piutang.
- Pembayaran utang bukan beban baru jika beban/persediaan telah dicatat saat pembelian.
- Transfer antar kas/bank bukan pemasukan atau pengeluaran.

## 11. Mode Offline dan Sinkronisasi

### 11.1 Data yang disimpan lokal
- App shell dan aset statis melalui Service Worker.
- Produk, kategori, satuan, harga, dan konfigurasi terakhir yang disinkronkan.
- Ringkasan stok terakhir.
- Antrean transaksi/operasi yang belum dikirim.
- Nota dan ringkasan transaksi lokal.

### 11.2 Operasi offline versi 1
Prioritas offline:
- Penjualan tunai dari katalog yang sudah tersimpan.
- Cetak nota lokal.
- Catat pengeluaran.
- Simpan transaksi pembelian atau penyesuaian sebagai draft offline bila diperlukan.

Operasi yang membutuhkan saldo terbaru atau persetujuan khusus harus diberi peringatan dan dapat ditunda hingga online. Laporan offline hanya berdasarkan snapshot lokal.

### 11.3 Antrean sinkronisasi
Setiap operasi memiliki:
- `operation_id` UUID.
- `device_id`.
- `created_at`.
- `operation_type`.
- `payload`.
- `sync_status`: pending, syncing, synced, conflict, failed.
- `retry_count` dan `last_error`.

### 11.4 Alur sinkronisasi
1. Simpan transaksi ke IndexedDB terlebih dahulu.
2. Tampilkan status “Tersimpan di perangkat — menunggu sinkronisasi”.
3. Saat koneksi pulih, kirim operasi berurutan.
4. Backend memeriksa `operation_id` untuk mencegah duplikasi.
5. Backend mengambil script lock, memvalidasi data dan stok, lalu menulis batch data.
6. Backend mengembalikan hasil dan referensi server.
7. Tandai operasi lokal sebagai synced.
8. Jika konflik, pertahankan data lokal dan tampilkan tindakan yang diperlukan; jangan timpa diam-diam.

### 11.5 Batasan offline
- Satu perangkat utama direkomendasikan untuk POS offline.
- Satu akun tidak berarti satu perangkat; karena itu sistem harus menampilkan perangkat aktif dan memperingatkan penggunaan transaksi offline dari perangkat lain.
- Transaksi offline tidak dapat mengetahui perubahan stok yang terjadi di perangkat lain selama perangkat ini terputus.
- Jika stok server tidak cukup saat sinkronisasi, operasi masuk status conflict untuk pemeriksaan pemilik.
- Sinkronisasi otomatis dicoba saat aplikasi terbuka dan event `online` terdeteksi; Background Sync digunakan hanya bila didukung browser.
- Pengguna tidak boleh menghapus data lokal yang masih pending.

## 12. Antarmuka, Design System, Visual, dan Motion

### 12.1 Arah visual

TokoKita harus terlihat seperti aplikasi bisnis modern, bukan spreadsheet yang diberi kulit antarmuka. Visual harus bersih, hangat, mudah dipindai, dan tetap sederhana untuk pemilik toko kecil.

Karakter visual:
- Modern, clean, ramah, dan profesional.
- Mengutamakan keterbacaan angka, harga, jumlah stok, dan status transaksi.
- Menggunakan kartu, ikon, grafik, ilustrasi ringan, serta ruang kosong yang cukup.
- Menghindari dekorasi berlebihan yang mengganggu kecepatan kasir.
- Tampilan konsisten di desktop, tablet, dan ponsel.

### 12.2 Warna dan tipografi

| Token | Warna | Penggunaan |
|---|---|---|
| Primary Teal | `#087F75` | Tombol utama, tautan aktif, elemen brand |
| Dark Navy | `#163B4D` | Sidebar, heading penting |
| Mint | `#E3F5F1` | Latar lembut kartu informasi |
| Main Background | `#F8FAF9` | Latar halaman |
| Surface | `#FFFFFF` | Kartu, tabel, modal |
| Success | `#16A34A` | Berhasil, stok aman, tersinkron |
| Warning | `#F59E0B` | Stok menipis, menunggu tindakan |
| Danger | `#DC2626` | Stok habis, gagal, transaksi berisiko |
| Neutral | `#64748B` | Teks sekunder dan metadata |

Tipografi:
- Heading: Plus Jakarta Sans.
- Body dan angka: Inter.
- Angka uang menggunakan format Rupiah dan tabular numerals agar kolom nominal rapi.
- Ukuran teks isi minimum disarankan 14px; label penting tidak boleh terlalu kecil.

### 12.3 Layout dan navigasi

**Desktop:**
- Sidebar kiri dengan logo, nama toko, ikon, dan menu berlabel.
- Sidebar dapat diciutkan.
- Topbar berisi breadcrumb, pencarian cepat, status online/offline, antrean sinkronisasi, dan menu profil.
- Area konten menggunakan lebar yang nyaman, bukan memenuhi layar dengan tabel terlalu rapat.
- Dashboard menggunakan grid kartu statistik dan panel grafik.

**Mobile:**
- Header ringkas dengan nama toko dan status koneksi.
- Navigasi bawah untuk Dashboard, Kasir, Barang, Transaksi, dan Lainnya.
- Menu tambahan dibuka melalui drawer.
- Form menggunakan satu kolom, tombol utama lebar, dan kontrol dengan area sentuh memadai.
- Keranjang POS tersedia sebagai panel atau bottom sheet.
- Tabel panjang berubah menjadi kartu atau dapat digulir secara horizontal dengan petunjuk visual.

### 12.4 Visual per halaman

**Dashboard:**
- Kartu statistik berikon untuk penjualan hari ini, transaksi, estimasi laba, saldo kas, dan stok menipis.
- Setiap kartu memakai ikon sederhana, angka utama, label periode, dan indikator perubahan bila data pembanding tersedia.
- Grafik garis penjualan dan grafik batang pemasukan/pengeluaran.
- Panel produk terlaris dan daftar aktivitas terbaru.
- Panel peringatan stok menggunakan warna status, bukan hanya ikon.
- Grafik wajib memakai data nyata; jangan menampilkan persentase tren jika periode pembanding tidak tersedia.

**Kasir / POS:**
- Grid kartu produk dengan nama, harga, satuan, dan gambar opsional.
- Kategori berupa chip yang dapat dipilih.
- Keranjang memiliki hierarki jelas: item, kuantitas, harga, diskon, subtotal, dan total.
- Tombol checkout menjadi aksi visual paling menonjol.
- Modal pembayaran menampilkan total besar, metode pembayaran, uang diterima, dan kembalian.
- Feedback suara hanya sebagai opsi yang dapat dimatikan; jangan mengandalkan suara sebagai satu-satunya notifikasi.

**Produk dan stok:**
- Foto thumbnail opsional untuk mempermudah identifikasi barang.
- Badge stok Aman, Menipis, Habis, dan Kedaluwarsa.
- Indikator batang stok hanya jika batas minimum/maksimum sudah diatur.
- Mutasi stok ditampilkan sebagai riwayat kronologis dengan tipe dan referensi.

**Pembelian dan pemasok:**
- Form pembelian memakai langkah yang jelas: pemasok, daftar barang, ringkasan, pembayaran, konfirmasi.
- Ringkasan total selalu terlihat pada desktop; pada mobile dapat menggunakan sticky summary.
- Status draft, diterima, sebagian dibayar, dan lunas memakai badge konsisten.

**Keuangan dan laporan:**
- Kartu saldo kas, pemasukan, pengeluaran, laba kotor, dan estimasi laba bersih.
- Grafik arus kas dengan legenda dan tooltip.
- Tabel transaksi keuangan menonjolkan tanggal, kategori, nominal, akun, dan referensi.
- Laporan menyediakan filter periode yang terlihat dan label rentang tanggal yang sedang dipakai.

**Pengaturan:**
- Kelompok pengaturan berbentuk kartu atau tab sederhana.
- Form profil toko, nota, pembayaran, dan backup dipisahkan agar tidak menjadi satu formulir panjang.

### 12.5 Ikon dan ilustrasi

- Gunakan satu keluarga ikon outline yang konsisten, misalnya Lucide.
- Ikon membantu pengenalan menu, bukan sekadar dekorasi.
- Ilustrasi SVG sederhana digunakan untuk empty state dan halaman bantuan.
- Hindari emoji sebagai ikon utama antarmuka produksi.
- Foto produk bersifat opsional; jika tidak ada foto, tampilkan placeholder kategori yang konsisten.

Ilustrasi yang dibutuhkan:
- `empty-products.svg` — belum ada produk.
- `empty-transactions.svg` — belum ada transaksi.
- `empty-search.svg` — hasil pencarian kosong.
- `offline-mode.svg` — perangkat sedang offline.
- `sync-error.svg` — sinkronisasi perlu tindakan.
- `backup-success.svg` — backup selesai.
- `store-welcome.svg` — onboarding toko baru.

### 12.6 Motion dan animasi

Animasi harus membantu pengguna memahami perubahan status dan perpindahan antarmuka. Animasi tidak boleh menunda transaksi, menghalangi klik, atau membuat angka sulit dibaca.

| Interaksi | Animasi | Durasi acuan |
|---|---|---:|
| Halaman dibuka | Fade-in konten utama, tanpa gerakan berlebihan | 180–260 ms |
| Kartu dashboard | Fade-up ringan saat pemuatan awal | 220–320 ms |
| Hover kartu/tombol | Elevasi 1–2px dan perubahan shadow | 120–180 ms |
| Sidebar desktop | Lebar dan label transisi | 180–240 ms |
| Drawer mobile | Slide-in dengan backdrop fade | 180–240 ms |
| Modal checkout | Scale 0.98 ke 1 dan fade-in | 140–200 ms |
| Toast | Slide/fade masuk dan keluar | 160–220 ms |
| Accordion | Tinggi dan opacity berubah | 160–220 ms |
| Produk masuk keranjang | Badge jumlah dan ringkasan diperbarui halus | 120–180 ms |
| Angka ringkasan | Count-up singkat hanya saat data pertama dimuat | Maks. 500 ms |
| Sinkronisasi | Ikon berputar saat proses berlangsung | Selama proses, tidak mengunci UI |
| Berhasil/gagal | Check atau alert icon dengan feedback singkat | 180–240 ms |

Ketentuan motion:
- Gunakan CSS transition/keyframes untuk animasi antarmuka sederhana.
- Gunakan IntersectionObserver hanya untuk reveal yang benar-benar diperlukan; jangan menunda konten inti.
- Hindari parallax, scroll hijacking, animasi looping dekoratif, dan animasi besar di halaman POS.
- Animasi tidak boleh mengubah urutan fokus keyboard.
- Implementasikan `prefers-reduced-motion: reduce`; sediakan versi tanpa gerakan untuk pengguna yang memintanya.
- Jangan melakukan animasi count-up berulang setiap kali dashboard melakukan refresh data.
- Saat offline atau sinkronisasi berlangsung, status harus tetap terbaca dan tidak hanya disampaikan melalui animasi.

### 12.7 Micro-interaction dan feedback

- Tombol memiliki state default, hover, focus, active, disabled, dan loading.
- Form menampilkan validasi dekat dengan field terkait.
- Aksi simpan menampilkan status yang akurat: “Tersimpan di perangkat”, “Menunggu sinkronisasi”, atau “Tersimpan di cloud”.
- Aksi yang mengubah stok, membatalkan transaksi, retur, restore, atau menghapus data memerlukan dialog konfirmasi yang menjelaskan dampaknya.
- Toast sukses/gagal tidak boleh menjadi satu-satunya tempat menyimpan informasi penting; status transaksi juga terlihat di halaman terkait.
- Empty state memberikan ilustrasi sederhana, penjelasan, dan tombol tindakan berikutnya.

### 12.8 Status online dan offline secara visual

- Online: badge hijau dengan label “Online”.
- Offline: badge amber/abu dengan label “Offline — data lokal”.
- Pending: badge dengan jumlah antrean, misalnya “3 menunggu”.
- Syncing: indikator proses dan teks “Menyinkronkan”.
- Synced: konfirmasi “Semua data tersinkron”.
- Conflict/Failed: badge peringatan dengan tombol “Periksa” atau “Coba lagi”.

Status tidak boleh bergantung pada warna saja; selalu sertakan teks dan ikon.

### 12.9 Aset visual dan direktori

Simpan aset dengan struktur yang konsisten:

```text
public/
  assets/
    brand/
      tokokita-logo.svg
      tokokita-mark.svg
      favicon.svg
    illustrations/
      empty-products.svg
      empty-transactions.svg
      empty-search.svg
      offline-mode.svg
      sync-error.svg
      backup-success.svg
      store-welcome.svg
    images/
      product-placeholder.webp
      category-grocery.webp
      category-beverage.webp
      category-household.webp
```

Ketentuan aset:
- Logo dan ilustrasi menggunakan SVG.
- Foto produk menggunakan WebP atau JPG yang dioptimalkan.
- Ikon memakai library ikon yang konsisten.
- Aset dekoratif tidak boleh menambah ukuran unduhan secara berlebihan.
- Gunakan placeholder saat foto produk belum tersedia.
- Jangan memakai foto stok yang memberi kesan produk tertentu adalah produk toko jika tidak sesuai.

### 12.10 Aksesibilitas dan keterbacaan

- Kontras teks dan latar harus memadai.
- Focus ring terlihat saat navigasi keyboard.
- Setiap ikon tombol memiliki accessible label.
- Form memiliki label yang jelas.
- Grafik menyediakan ringkasan teks atau tabel pendamping.
- Status stok dan sinkronisasi tidak hanya dibedakan dengan warna.
- Target sentuh pada perangkat mobile disarankan minimal 44×44 CSS pixel.
- Tetap mendukung `prefers-reduced-motion`.

## 13. Backup, Ekspor, dan Pemulihan

- Backup berkala spreadsheet ke Google Drive.
- Ekspor data per modul ke CSV.
- Backup mencakup semua tab dan versi skema.
- Restore hanya untuk pemilik dan membutuhkan konfirmasi kuat.
- Uji restore wajib dilakukan sebelum produksi.
- Antrean lokal yang belum sinkron harus diekspor/dipertahankan sebelum pemulihan server.

## 14. Kinerja dan Kualitas

- Gunakan batch read/write; hindari request per sel.
- Cache data referensi di frontend dan CacheService bila sesuai.
- Gunakan pagination untuk tabel besar.
- Hindari formula spreadsheet berat untuk business logic.
- Terapkan retry exponential backoff pada error sementara dan kuota.
- Tampilkan status API, offline, dan antrean sinkronisasi secara jelas.
- Jangan menampilkan “berhasil tersimpan di cloud” sebelum backend mengonfirmasi.

## 15. Kriteria Penerimaan

1. Satu akun pemilik dapat login dan logout.
2. Spreadsheet privat menjadi sumber data cloud utama.
3. Seluruh modul produk, stok, pembelian, POS, nota, pelanggan, pemasok, keuangan, utang/piutang, retur, dan laporan berfungsi.
4. Setiap perubahan stok mempunyai mutasi dan referensi.
5. Perhitungan HPP, laba, saldo, dan piutang/utang konsisten.
6. Nota dapat dicetak dan dicetak ulang.
7. PWA dapat dibuka dan app shell tersedia offline setelah kunjungan online pertama.
8. Transaksi offline disimpan di IndexedDB.
9. Antrean tidak hilang ketika aplikasi ditutup normal atau browser dimulai ulang.
10. Sinkronisasi mencegah transaksi ganda.
11. Konflik tidak menimpa data diam-diam.
12. Pengguna dapat membedakan data lokal dan data yang sudah tersinkron.
13. Backup dan restore teruji.
14. Tidak ada secret di frontend atau repository publik.
15. Tampilan responsif dan tidak memiliki error kritis.
16. Dashboard menggunakan kartu statistik, grafik, ikon, dan daftar aktivitas yang bersumber dari data nyata.
17. Halaman POS memiliki visual produk, keranjang, ringkasan total, dan checkout yang mudah digunakan.
18. Empty state, loading state, error state, dan success state tersedia untuk modul utama.
19. Animasi transisi terasa halus dan tidak menghambat proses kasir.
20. Status online, offline, pending, syncing, synced, conflict, dan failed dapat dikenali melalui teks serta ikon.
21. Antarmuka mendukung `prefers-reduced-motion` dan navigasi keyboard.
22. Ilustrasi dan ikon konsisten serta relevan dengan fungsi antarmuka.

## 16. Risiko dan Mitigasi

| Risiko | Mitigasi |
|---|---|
| Kuota Apps Script tercapai | Batch operasi, cache, pantau kuota, retry terkontrol |
| Spreadsheet lambat saat membesar | Pagination, arsip data lama, ukur performa, rencana migrasi |
| Dua transaksi mengubah stok bersamaan | ScriptLock, validasi stok, satu POS utama |
| Transaksi offline terkirim dua kali | UUID idempotensi dan SyncLog |
| Konflik stok sesudah offline | Status conflict dan pemeriksaan pemilik |
| Spreadsheet diedit manual | Proteksi tab/range dan edit lewat aplikasi |
| Secret bocor | Secret server-side, rotasi kredensial, jangan commit ke Git |
| Data lokal hilang | IndexedDB, jangan hapus pending queue, backup server |

## 17. Roadmap Pengembangan

**Fase 1 — Fondasi:** PWA shell, hosting, Apps Script backend, spreadsheet schema, login pemilik, pengaturan toko.

**Fase 2 — Inventaris:** produk, kategori, satuan, konversi, stok, mutasi, stok opname.

**Fase 3 — Penjualan:** POS, pembayaran, nota, riwayat transaksi, retur.

**Fase 4 — Pembelian:** pemasok, pembelian, penerimaan barang, utang pemasok, retur pembelian.

**Fase 5 — Keuangan:** kas, rekening, pengeluaran, pemasukan, piutang, laporan laba dan arus kas.

**Fase 6 — Offline:** Service Worker, IndexedDB, queue, idempotensi, conflict handling, status sinkronisasi.

**Fase 7 — QA:** uji data, transaksi ganda, stok, laporan, offline/online, backup/restore, keamanan, dan responsivitas.

## 18. Kondisi untuk Migrasi Database

Google Sheets harus dievaluasi ulang dan diganti dengan database relasional jika:
- Volume transaksi meningkat dan sheet melambat.
- Banyak perangkat harus bertransaksi bersamaan.
- Diperlukan multi-cabang atau banyak pengguna.
- Sinkronisasi dan konflik semakin sering.
- Kebutuhan audit, laporan, atau query melampaui kemampuan spreadsheet.

Arsitektur aplikasi harus memakai lapisan repository/service agar sumber data dapat dipindahkan ke MySQL/PostgreSQL tanpa menulis ulang seluruh UI.

---

**PRINSIP AKHIR:** TokoKita harus tetap sederhana bagi pemilik toko, tetapi disiplin dalam pencatatan. Google Sheets menjadi penyimpanan cloud utama untuk menekan biaya, IndexedDB menjaga pekerjaan offline, dan backend memastikan validasi serta konsistensi transaksi.

**END OF DOCUMENT — TOKOKITA PRD v1.2**
