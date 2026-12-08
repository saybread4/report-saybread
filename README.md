# Dashboard — pindah ke TiDB Cloud + login NIK (Cloudflare Pages)

## Tahap 1s — halaman KPI (WYO)
Tidak ada migrasi SQL; cukup deploy. Sub halaman KPI (peringkat BAM) dan Kriteria. Akses: Admin Utama, Administrator, serta KOORBAM / Admin KOORBAM / BAM di area KOORBAM WYO. Menu berada setelah Trend / History; kedua sub halaman punya satu tombol Download (CSV / Excel / JPG). Hitungan di `functions/_lib/handlers/kpi.js`; tes `test/kpi.test.mjs`.

## Tahap 1r — kotak "Perbarui dashboard otomatis" dihapus
Unggah/hapus data tidak lagi memicu refresh. Setelah selesai, pesan hasil mengingatkan menekan **Perbarui Dashboard** (sekali, setelah semua data masuk). Kode `autoRf`, `RF_FOR`, dan kotak `#dmAuto` dihapus dari `index.html`.

## Tahap 1q — tulis harian lebih ringan (Stock)
**Tidak ada migrasi wajib.** Cukup deploy. Dipakai otomatis begitu stock hari berikutnya diunggah (atau `DELETE FROM mv_meta WHERE k = 'stock_fp';` lalu Perbarui Dashboard tanpa Shift; jangan Shift+klik, itu menghitung ulang SEMUA).

- **Penyebab**: tiap refresh stock menulis ulang ~195 ribu baris `mv_stock_idx`, dan tiap baris mengulang teks toko/item/cabang/BAS/AS/JSON toko (sekitar 400 byte). Tulis dikenai RU per byte (`INSERT mv_stock_idx` + `COMMIT` = bagian terbesar RU harian).
- **Sekarang** `mv_stock_idx` hanya menulis angka (kode, qty, qpd, 7 indeks). Kolom teks lama dibiarkan NULL (tanpa `ALTER TABLE`). Teks disimpan sekali di tabel kecil `mv_stock_dict` (dim, k, v), dibangun di awal langkah stock dari `mv_stock_last`, `toko`, `modis`, dan item/jenis stock.
- **Baca**: `getmeta` memakai kamus itu (2 pemindaian kolom angka, dulu 7 `GROUP BY` bersama teks). Filter area memakai `kode IN (...)` dari `mv_stock_last` (dulu `REGEXP_REPLACE` di setiap baris). Sebelum refresh stock pertama dengan versi ini (kamus kosong) semua halaman memakai cara lama.
- Kode: `refresh.js` (`SQL.stockDict`, `SQL.stockIdx`, `STORE_SRC`), `handlers/read.js` (`stockScope`, `stockDict`, `stockKeys`). Tes: akhir `test/sqlite.test.mjs`. SQL refresh khusus MySQL (`CRC32`, `JSON_ARRAY`) tidak bisa dijalankan di SQLite; uji dengan satu kali Perbarui Dashboard dan buka halaman Stock.
- Jalur cadangan lama (`stockEach`, `stockNumericRowsSlow`) membaca kolom teks, jadi pada baris baru (teks NULL) tidak lagi bermakna; jalur cepat adalah yang dipakai.

## Tahap 1p — hemat RU (target: muat di kuota gratis 50 juta RU / bulan)
**Jalankan `migrasi-hemat-ru.sql` sekali di SQL Editor TiDB, lalu deploy.**

Temuan dari Diagnosis (SQL Statement + slow query):
1. **Cache baca tidak pernah aktif.** `schema.sql` tidak membuat tabel `data_updates` (dulu hanya dibuat `migrasi-1e.sql`, yang tidak ikut di zip). Tanpa tabel itu versi data = kosong, sehingga SEMUA hasil `get*` dihitung ulang tiap dibuka (kamus filter Stock 7 query x ~750 RU, trend ~1.400 RU, dst.). Sekarang tabel dibuat otomatis (`dataupdates.js`) dan ada di `schema.sql`.
2. **Cache kini disimpan juga di TiDB untuk semua hasil baca** (bukan hanya `getrows`), jadi tetap terpakai walau Cache API Cloudflare tidak aktif / isolate Worker baru. Pembacaan cache = 1 query kunci utama. `read_cache` dikosongkan dengan `TRUNCATE` (hampir tanpa RU) setiap Perbarui Dashboard selesai; `DELETE ... WHERE created_at` yang memindai tabel dihapus.
3. `getmeta`: cadangan `MAX(created_at)` (memindai seluruh `stock`, ~420 RU, 45x/hari) dihapus.
4. `admininfo` (COUNT(*) seluruh tabel, ~1.500 RU untuk `sales_item`) kini di-cache 10 menit.
5. Ping "online" dari tiap 60 detik menjadi 5 menit (tiap ping = SELECT + UPDATE); `ONLINE_MINUTES` 3 -> 10; polling tab Online 20 -> 60 detik.
6. Index ganda dibuang (biaya tulis): `stock.idx_stock_tanggal`, `stock.idx_stock_kode`, `trend.idx_trend_periode`.
7. File ganda `functions/_lib/read.js` (identik dengan `handlers/read.js`, tidak dipakai) dihapus.

Bila data diisi lewat skrip Python/bot langsung ke TiDB, tambahkan di akhir skrip: `INSERT INTO data_updates (nama, updated_at) VALUES ('import', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE updated_at = UTC_TIMESTAMP();` supaya cache lama dibuang (tanpa itu cache bertahan maks. 6 jam; Perbarui Dashboard juga membuangnya).

Belum dikerjakan (bagian terbesar sisa RU = tulis): `mv_stock_idx` menyimpan teks toko/item berulang di ~195 ribu baris; kamus teks bisa dipisah ke tabel kecil sehingga tulis harian jauh lebih ringan. Perlu uji di TiDB Anda, jadi tidak dicampur di tahap ini.

## Tahap 1o — sub halaman Bake Plan (Perform Toko)
**Tidak ada migrasi SQL dan tidak ada query baru.** Cukup deploy `index.html`. Bake Plan memakai data bulanan yang sama dengan **Per Item** (penjualan, QPD, BA, stock dough).

- Tombol **Bake Plan** di Perform Toko, setelah Per Item (hanya Perform Toko, bukan Perform Cabang). Pilih toko dan bulan seperti biasa.
- **Item Pareto** = 30% dari jumlah item dengan QPD tertinggi (dibulatkan ke 30% terdekat, minimal 1; item tanpa penjualan tidak pernah Pareto). Persen bisa diubah.
- **Target produksi item/hari** = % kontribusi item x target QPD toko x (1 + buffer), lalu **minimal 4 pcs (Pareto) dan 2 pcs (Non Pareto)**. Item yang masih **ada stock** tetap dapat target (minimal Non Pareto) walau belum laku; item tanpa penjualan dan tanpa stock = 0. Kedua minimal bisa diubah.
- **Pembagian batch** (1-4 batch): item Pareto = Batch 1 sekian % (default 60), sisanya rata; Non Pareto cukup Batch 1 (bisa dimatikan). Jumlah antar batch selalu tepat sama dengan target.
- **Tabel utama**: item (Deskripsi), STATUS (Pareto), **MODIS** (modul tempat item berada, dari data stock; merah "Tidak Aktif" bila tidak ada di modul aktif toko), penjualan, stock, dan **RENCANA PRODUKSI / HARI** (TARGET + qty tiap batch). Di atas kartu ada keterangan **DOMAIN** dan **MODIS toko** (semua modul aktif toko, urut A-Z digabung, mis. `RSBDRSBP1`, sama dengan Master Excel); keduanya juga ada di JPG / Excel / CSV dan judul cetak.
- **Item yang disembunyikan**: sama dengan halaman Stock, item MODIS "Tidak Aktif" yang stock-nya 0 tidak ditampilkan. Item itu juga tidak ikut dihitung (jumlah item, Pareto 30%, % kontribusi, QPD toko). Item "Tidak Aktif" yang masih ada stock tetap tampil (label merah) dan mendapat target minimal Non Pareto.
- **ALOKASI BAKE** (seperti Excel): satu tabel di bawah tabel utama untuk semua batch. NO dan DESKRIPSI hanya sekali di kiri; di kanan tiap batch punya blok QTY, THAW, PROOF, BAKE, READY + garis waktu titik per 15 menit (kuning = thaw, pink = proof, merah = bake, hijau = ready). Baris = item yang diproduksi di salah satu batch. Batch dimulai dari jam **thaw**; item yang namanya memuat kata kunci (default `PIE`) tanpa proof (kotak gelap). Batch yang ada item mulai bake setelah 19.00 diberi tanda peringatan (batas produksi di SOP). Opsi "Tampilkan garis waktu" hanya menyembunyikan titik di layar.
- **Cetak**: tombol Cetak mencetak tabel utama dan ALOKASI BAKE lengkap dengan garis waktu (kartu ringkasan di atas tidak ikut dicetak). Aturannya:
  - **Satu halaman A4**: lebar dan tinggi isi diukur lalu diskala (transform scale) agar semua tabel muat satu halaman. Orientasi **dipilih otomatis** (mendatar, atau tegak bila jelas membuat tulisan lebih besar); tabel kecil boleh diperbesar sampai 1,5x. Toko dengan puluhan item dan banyak batch tetap satu halaman tetapi hurufnya kecil.
  - **Tanpa header/footer browser** (judul halaman, alamat web, tanggal, nomor halaman): `@page` margin 0, jarak tepi 6 mm dibuat sendiri. Kalau di dialog cetak masih muncul, matikan opsi "Headers and footers".
  - **Tidak ada halaman kosong**: `html`/`body` dinetralkan saat cetak (body punya `min-height:100vh` di layar yang dulu membuat halaman 2 kosong).
  - Judul cetak: nama toko, Domain, MODIS, bulan, jumlah hari, target QPD, waktu cetak.
  - **Bila web ditanam di halaman lain (mis. Google Sites)**, browser memblokir `window.print()` dari frame tersemat; otomatis dibuka **jendela baru** berisi hasil cetak yang sama (dialog cetak otomatis, tombol Cetak, atau Ctrl+P). Bila jendela baru juga diblokir, JPG diunduh. Cara paling mulus tetap membuka web lewat "Buka di tab baru".
- **Download JPG / Excel / CSV** mengikuti tampilan web: bilah info (TOKO, DOMAIN, BULAN, TARGET QPD), tabel utama, keterangan warna titik, lalu ALOKASI BAKE (NO dan DESKRIPSI sekali di kiri, batch berjajar ke kanan). JPG: status berbentuk pil dan linimasa berupa bilah bersambung berujung membulat dengan gradasi halus. Excel (.xls): sel header digabung seperti di web, angka tetap angka (QPD, persen), linimasa berupa sel berwarna bersambung bergaya Gantt (garis putih antarbaris), halaman A4 mendatar muat satu lebar. CSV: dua blok (tabel utama, lalu ALOKASI BAKE) dengan kode fase T / P / B / R. Kode: `bakeSpecs`, `bakeJpg`, `bakeXls`, `bakeCsv` di `index.html` (XBook mendapat `raw`, `MergeDown`, dan `Index` tambahan; XBookX untuk Master Excel tidak diubah).
- Pengaturan (kecuali target QPD) diingat di browser; **Atur ulang** mengembalikan nilai awal.
- Kode: `index.html` (blok `BAKE PLAN`; hitungan murni di antara `BAKEPLAN-START` dan `BAKEPLAN-END`). Tes: `test/bakeplan.test.mjs`.

## Tahap 1n — hapus akun & pantauan "Online" (Admin Utama + Administrator)
**Tidak ada migrasi wajib.** Kolom `sessions.last_seen` dibuat otomatis saat pertama dipakai (`migrasi-online.sql` hanya bila akun database tidak boleh `ALTER TABLE`).

- **Hapus akun**: tombol **Hapus** di Kelola Pengguna (`POST /api/admin/users {action:'delete', nik, confirm}`). Boleh oleh Admin Utama dan Administrator. Aturan: tidak bisa menghapus akun sendiri; Administrator tidak bisa menghapus Admin Utama; Admin Utama terakhir tidak bisa dihapus; `confirm` harus sama dengan NIK. Sesi target langsung diakhiri, tercatat di `audit_log` (`hapus_user`).
- **Sedang online**: tab **Online** di Kelola Pengguna (`GET /api/admin/online`), titik hijau juga muncul di daftar Pengguna. Browser mengirim denyut `GET /api/auth/ping` tiap 60 detik saat tab terlihat; setiap permintaan API juga memperbarui `last_seen` (maksimal sekali per 60 detik per sesi, ditahan di memori agar tidak membebani database). **Online** = terlihat <= 3 menit (`ONLINE_MINUTES` di `auth.js`); **Masuk (tidak aktif)** = sesi masih berlaku tapi tab ditutup/tidak terlihat. Administrator tidak melihat akun Admin Utama (sama seperti daftar pengguna).
- **Nama HURUF BESAR**: nama akun otomatis huruf besar saat tambah/ubah akun, daftar mandiri, dan persetujuan. Tampilan daftar pengguna juga selalu huruf besar. Opsional `migrasi-nama-besar.sql` mengubah nama lama di database sekali jalan.
- Tabel Kelola Pengguna dilebarkan dan semua kolom satu baris (area panjang dipotong `…`, arahkan kursor untuk melihat lengkap).

## Tahap 1m — stock per toko (unggahan stock sebagian cabang)
**Tidak ada migrasi SQL wajib.** Cukup deploy, lalu tekan **Perbarui Dashboard** sekali (sidik jari stock berubah, jadi langkah stock otomatis dihitung ulang).

- Sebelumnya semua toko memakai satu tanggal stock: `MAX(tanggal)` di tabel `stock`. Mengunggah stock 2 Des untuk sebagian cabang membuat toko lain **hilang** dari halaman Stock.
- Sekarang **tiap toko memakai tanggal stock terbaru miliknya sendiri**, asal tidak lebih tua dari **3 hari** (tanggal stock terbaru dihitung hari ke-1; ubah `STOCK_WINDOW_DAYS` di `refresh.js`). Contoh: 2 Des diunggah untuk Bandung saja → Bandung memakai 2 Des, cabang lain tetap 1 Des; toko yang terakhir mengirim stock lebih dari 3 hari lalu tidak tampil (seperti perilaku lama).
- Tabel bantu baru `mv_stock_last` (satu baris per toko: kode, tanggal stock yang dipakai). Dibuat otomatis (`CREATE TABLE IF NOT EXISTS`) dan diisi di awal langkah stock saat Perbarui Dashboard. Sebelum refresh pertama versi ini, tabelnya belum ada dan semua halaman memakai perilaku lama.
- Label **Stock Update Tgl** menjadi mis. `02/12/2026 (sebagian toko memakai 01/12/2026)` bila tanggalnya campuran. Total Stock / DSI kini campuran tanggal tersebut.
- Ekspor **JFA** (Data Stock BAM) ikut memakai stock per toko; nama file dan `tgl` memakai tanggal terbaru.
- Sidik jari stock kini mencakup seluruh data stock di jendela 3 hari (termasuk tanggal), sehingga unggahan susulan di tanggal mana pun dalam jendela terdeteksi.
- Jangan unggah stock dengan mode **Ganti** untuk unggahan sebagian: mode itu menghapus data lama dulu.
- Biaya RU: satu pemindaian indeks stock 3 hari per refresh yang berubah (untuk `mv_stock_last` dan sidik jari). Query pengisi tetap dibagi 8 bagian dan hanya membaca baris terpilih.
- Kode: `functions/_lib/handlers/refresh.js` (`STOCK_LAST_SQL`, query `stockIdx`, `STOCK_FP`), `read.js` (`getmeta`, `getexcelfd`, `stockTglLabel`, `kelompokTanggal`). Tes: `test/stocklast.test.mjs`.

## Tahap 1l — halaman Cek Data (Admin Utama & Administrator)
**Tidak ada migrasi SQL.** Cukup deploy.

- Tombol **Cek Data** di header (di sebelah **User**), hanya terlihat untuk Admin Utama dan Administrator. Server juga menolak jabatan lain (HTTP 403), jadi aman walau fungsinya dipanggil langsung.
- Isi: rekap per tanggal dari tabel **mentah** `sales_toko` (bukan tabel ringkasan `mv_*`): **Tanggal, Produksi, Sales Qty, Sales Rp, BA Qty, BA Rp**, plus baris TOTAL. Dengan begitu angkanya bisa dicocokkan langsung dengan file asli, tanpa menunggu Perbarui Dashboard.
- Filter **Dari / Sampai tanggal**. Tanpa pilihan: awal bulan dari tanggal data terakhir sampai tanggal data terakhir. Rentang maksimal 400 hari.
- **Satu tombol Download** (menu CSV / Excel). CSV = data harian saja. Excel = file `.xlsx` asli (tanggal berupa tanggal, angka berupa angka) + baris TOTAL.
- Petunjuk data kurang (hanya di layar): tanggal **tanpa data sama sekali** di antara tanggal pertama dan terakhir (baris kuning "Tidak ada data"), dan tanggal dengan **jumlah toko jauh di bawah biasanya** (< 90% median, tanda ⚠). Keduanya hanya petunjuk: toko tutup/baru buka juga bisa membuat jumlah toko turun.
- Hemat RU: satu query `GROUP BY tanggal` pada rentang yang dipilih (memakai kunci utama `tanggal, kode`) + satu query MIN/MAX; tidak di-cache supaya selalu data terbaru.
- Kode: `functions/_lib/handlers/cekdata.js` (fungsi `admincekdata`, argumen `[dari, sampai]`), tampilan di `index.html` (`openCek`, `ckLoad`, `ckDraw`, `dlCek`). Tes: `test/cekdata.test.mjs`.

## Tahap 1k — HTTP 503 setelah "Perbarui Dashboard"
Gejala: setelah unggah data + Perbarui Dashboard, halaman Stock dan Rank menampilkan "Gagal memuat data: HTTP 503". Pesan ini BUKAN dari
kode aplikasi (kode ini tidak pernah menjawab 503); ia datang dari Cloudflare saat Worker melebihi batas CPU / memori / subrequest.
Penyebab yang ditemukan: setelah refresh, versi data berubah sehingga SEMUA cache hasil baca tidak terpakai. Pada saat itu halaman Stock
memindai seluruh `mv_stock_idx` (~195 ribu baris) dua kali (getmeta + getrows), ~45 query dan ratusan ribu objek di memori Worker.

Perbaikan (tanpa migrasi SQL; tabel `read_cache` dibuat otomatis):
- `getmeta`: kamus filter kini dihitung database (`GROUP BY`), bukan dengan memindai baris di Worker. Tinggal ~7-9 query kecil.
- `getrows`: tiap halaman langsung diubah menjadi potongan teks JSON (`RawJson`), tanpa 195 ribu array di memori dan tanpa `JSON.stringify` ulang.
- Hasil besar (`getrows`, ~8 MB) disimpan di TiDB (`read_cache`, `readcache.js` lapis 3); pembukaan berikutnya hanya 1 query (header `X-Cache: HIT-DB`).
- Cara lama (memindai baris) tetap ada sebagai cadangan bila SQL jalur cepat ditolak database.
- Tes: `node --test "test/*.test.mjs"` (120 tes; 1 tes lama gagal karena `migrasi-1e.sql` tidak ikut di zip).
- **Rank**: tab Cabang / Cabang PNL / BAM / BAS / BASTR / AM / AS tetap seperti semula. Di atasnya ada filter **KOORBAM, BAM, CAB PNL, CABANG** yang saling terhubung (memilih satu filter mempersempit daftar tiga lainnya; `mkFilters` mode `faceted`). Data BARU dimuat setelah klik **Terapkan** (Reset = kosongkan filter; filter kosong = semua dalam cakupan). Terapkan memuat satu kelompok (tab yang aktif, `getRankCab(..., a[3])`, ~4 query, dulu 6 kelompok ~24 query); pindah tab memuat kelompok itu bila belum ada. Master Excel tetap memuat semua (`rdEnsure`).
- **KOORBAM** diambil dari kolom `toko.k_bam` lewat `getkoorbam` (kombinasi k_bam + bam + cabang, dibatasi area pengguna; hanya jabatan yang boleh melihat Rank BAM). Pasangan BAM+cabang yang tokonya belum punya k_bam muncul sebagai "(Belum ada KOORBAM)". Bila kolom `k_bam` belum ada di tabel toko, filter KOORBAM kosong dan filter lain tetap jalan. Filter bekerja per CABANG (toko BAM lain di cabang yang sama ikut), sama seperti filter BAM sebelumnya.
- **Pesan galat 503 kini terbaca**: jawaban non-JSON dari Cloudflare ditampilkan (mis. `error code: 1102` = batas CPU/memori Worker, plus ray id), bukan sekadar "HTTP 503".
Bila 503 masih muncul: Cloudflare -> Workers & Pages -> project -> Functions -> Real-time logs, buka halaman Stock, dan lihat pesan
"Exceeded CPU Limit" / "Exceeded Memory" / "Too many subrequests".

Status: **tahap 1j — Rank BAM, perbaikan Stock >10.000 baris, hemat RU**. Tes: `node --test "test/*.test.mjs"` (112 tes; 1 tes lama gagal karena `migrasi-1e.sql` tidak ikut di zip, bukan karena perubahan ini).

## Tahap 1j
- **Rank BAM** (grup `bam`): tombol di halaman Rank tepat sebelum BAS (juga sheet Excel "Rank BAM"). Hanya untuk jabatan KOORBAM, ADMIN_KOORBAM, ADMINISTRATOR, ADMIN_PUSAT (`canRankBam` di `auth.js`, `can.rankbam` untuk tampilan). Jabatan lain (BAM, BAS, BASTR) tidak menerima grup ini dari server dan querynya tidak dijalankan. Dikelompokkan dari kolom `toko.bam`. Rank kini 7 grup x maks 4 rentang tanggal = maks 28 query (hasilnya di-cache).
- **Stock**: `mv_stock_idx` dibaca per halaman dan tiap halaman langsung dilipat (`stockEach`, `stockDictionaries`, `stockNumericRows`), baris mentah tidak disimpan. Sebelumnya `db.query` memotong diam-diam di 10.000 baris sehingga sebagian toko tidak muncul; memuat semuanya sekaligus (`queryAll`) melebihi memori Worker -> HTTP 503 untuk SEMUA permintaan.
- `CACHE_REV` di `readcache.js`: naikkan setiap bentuk keluaran fungsi `get*` berubah.

- **Stock dibaca lewat `_tidb_rowid`** (kunci baris internal TiDB; tanpa mengurutkan seluruh tabel per halaman), otomatis jatuh ke cara OFFSET bila ditolak.
- **Grup Rank BAM dimuat terpisah** (`getRankCab(..., 'bam')`, hanya saat tab BAM dibuka atau Excel Rank diunduh): pemuatan Rank biasa tetap 6 grup / 24 query.

## Tahap 1i — hemat RU TiDB Cloud (kuota gratis Starter: 50 juta RU / bulan / instance)
**Tidak ada migrasi SQL.** Tabel `mv_meta` dibuat otomatis saat refresh pertama. Cukup deploy.

Hasil ukur di Diagnosis → SQL Statement (3 hari pertama): refresh penuh (`INSERT INTO mv_*`) ± 2,5 juta RU, `COMMIT` (tulis) 1,5 juta, query Rank ± 0,4 juta + bacaan `mv_tgl` ± 0,26 juta.

1. **Refresh inkremental** (`functions/_lib/handlers/refresh.js`). Potongan yang isinya tidak berubah TIDAK ditulis ulang:
   - Penjualan harian (`mv_tgl`): tiap jendela 10 hari dibandingkan dengan sumbernya (jumlah baris, qty, rp, margin, BA, produksi, stock DOUGH); sama -> dilewati.
   - Item bulanan (`mv_mon_rows`, `mv_mon_same`): per bulan dibandingkan dengan `sales_item`; bulan yang sama dilewati, bulan yang beda dihapus lalu diisi ulang (tanpa `TRUNCATE` semua bulan). Bila bulan baru masuk (nomor `mi` bergeser) bulan yang bergeser otomatis dihitung ulang.
   - Stock (`mv_stock_idx`): sidik jari data sumber (stock tanggal terbaru, toko, modis, sales_item bulan berjalan, tanggal terakhir penjualan) disimpan di `mv_meta`; sama -> 8 INSERT berat dilewati.
   - **Shift + klik "Perbarui Dashboard"** = hitung ulang SEMUA seperti dulu (gunakan bila curiga ringkasan tidak cocok).
   - Pembanding berbasis jumlah; dua perubahan yang saling meniadakan dalam satu jendela tidak terdeteksi (sangat jarang). Shift + klik mengatasinya.
2. **Cache hasil baca di server** (`functions/_lib/readcache.js`, dipakai `api/rpc/[fn].js`). Fungsi `get*` disimpan per (fungsi, argumen, jabatan+area, versi data). Versi data = `MAX(updated_at)` di `data_updates`; impor, hapus, refresh, dan ubah Gempar/override mencatat versi baru. Lapis memori Worker + Cloudflare Cache API (bila tersedia; bila tidak, tetap jalan tanpa penghematan). Header respons `X-Cache: HIT/MISS` untuk memeriksa. Batas umur cache 6 jam.
3. **Pemakaian yang disarankan**: matikan "Perbarui dashboard otomatis", unggah semua data hari itu, lalu tekan **Perbarui Dashboard** SEKALI. Unggah hanya data baru dengan mode "Tambah / perbarui", bukan "Ganti" untuk rentang besar.

Belum dikerjakan (kandidat berikutnya): kolom `knorm` berindeks di `toko`/`stock`/`modis` (menghilangkan `REGEXP_REPLACE` di join Rank dan stock), `mv_mon_*` berkunci tahun-bulan alih-alih `mi`.

Status: **tahap 1f — Perbarui Dashboard bertahap, Administrator tidak melihat Admin Utama, chip Muat ulang & cakupan dihapus**.
Tes otomatis (101 tes; sebagian dijalankan terhadap SQLite sungguhan, bukan hanya tiruan): `node --test "test/*.test.mjs"`.

## Tahap 1h — hasil query dipotong di 10.000 baris
Driver TiDB memotong setiap SELECT di **10.000 baris tanpa pesan galat**. Akibatnya Perform Cabang berhenti di tengah (mis. 26 Okt, atau 6 Nov) walau
`sales_toko` dan `mv_tgl` lengkap. Semua pembacaan yang bisa besar kini lewat `queryAll()` (`functions/_lib/ks.js`): per halaman 9.000 baris dengan ORDER BY tetap.
Pembacaan baru yang bisa >10.000 baris WAJIB memakai `queryAll()`. `db.query` mencatat PERINGATAN di log bila hasilnya tepat 10.000 baris.
Belum dipaginasi: `mv_stock_idx` (halaman Stock) dan beberapa query agregat kecil; cek `SELECT COUNT(*) FROM mv_stock_idx;`.

## Tahap 1g — Perbarui Dashboard aman & pembacaan lebih ringan
**Tidak ada migrasi SQL.** Cukup deploy.

- **Refresh tidak lagi mengosongkan tabel lebih dulu.** Langkah 1–3 (tanggal, daftar toko, daftar bulan) memakai transaksi (hapus + isi atomik).
  Langkah 4 (penjualan harian, `mv_tgl`) dikerjakan per jendela 10 hari (3 per bulan), tiap jendela = hapus + isi dalam satu transaksi.
  Jika satu potongan gagal (mis. HTTP 503), isi lama potongan itu tetap utuh, dan data bulan lain tidak ikut hilang
  (dulu `TRUNCATE` dulu baru isi: gagal di tengah = November kosong/terpotong sampai refresh berikutnya berhasil).
- Langkah 1–4 aman diulang, jadi browser mengulang otomatis (maks. 3x) saat gangguan sementara. Langkah 5–7 tetap tidak diulang otomatis.
- Semua fungsi baca (`get*`) diulang otomatis (maks. 2x) di browser bila server menjawab 502/503/504 atau koneksi putus.
- `getrows` (seluruh baris Stock) hanya mengambil kolom angka/indeks, bukan teks panjang, sehingga jauh lebih hemat memori Worker.
- Bila data November masih terpotong setelah refresh sukses, berarti `sales_toko` memang belum lengkap (upload belum selesai): cek dengan
  `SELECT MAX(tanggal), COUNT(DISTINCT tanggal) FROM sales_toko WHERE tanggal >= '2026-11-01';` dan bandingkan dengan `mv_tgl`.

## Tahap 1f — Perbarui Dashboard
**Tidak ada migrasi SQL baru.** Cukup deploy.

**Apa itu "Perbarui Dashboard" (dulu "Perbarui ringkasan" / "Refresh")?** Halaman Rank, Perform, dan Monitor tidak menghitung dari data mentah setiap kali dibuka
(terlalu berat). Hasil hitungnya disimpan di TiDB sebagai **tabel ringkasan** (`mv_dates`, `mv_ks`, `mv_mon_list`, `mv_tgl`, `mv_mon_rows`, `mv_mon_same`,
`mv_stock_idx`). Tombol ini menghitung ulang tabel-tabel itu dari data mentah (`sales_toko`, `sales_item`, `stock`, ...). Setelah upload data baru, dashboard
baru memakai data tersebut setelah ringkasan dihitung ulang (otomatis bila kotak "Perbarui dashboard otomatis" dicentang).

- **7 langkah**: 1 tanggal · 2 daftar toko · 3 daftar bulan · 4 penjualan harian · 5 penjualan item bulanan · 6 penjualan item tanggal sama · 7 stock.
  Langkah 4–6 dipecah menjadi potongan kecil (per bulan, dan 5–6 juga per 4 bagian kode toko) supaya tidak melewati batas transaksi/memori/waktu TiDB.
  Satu permintaan = satu potongan; progres tampil sebagai "Memperbarui dashboard 5 / 7 (3/16)".
- **Otomatis setelah upload hanya mengerjakan yang terdampak**: stock → langkah 7; stock_toko → 4; toko → 2 dan 7; sales_item → 5, 6, 7; modis → 7;
  sales_toko → semua; budged/trend/item/gempar → tidak perlu. Tombol manual selalu menjalankan semua langkah.
- **Bila gagal**, pesan lengkap dari database ditampilkan (langkah, potongan, dan pesan aslinya) supaya penyebabnya mudah dicari.
- Chip "Muat ulang" dihapus (data baru dimuat otomatis setelah Perbarui Dashboard; di layar HP tombol itu ada di header). Chip cakupan "SEMUA BAM · Semua Cabang" dihapus.
- Administrator tidak melihat akun Admin Utama di daftar pengguna maupun permintaan reset.

## Tahap 1e — yang berubah
**Jalankan `migrasi-1e.sql` di TiDB SEBELUM deploy** (tabel `data_updates` + akun Administrator). Tanpa itu, aplikasi tetap jalan,
hanya chip "Diperbarui" kosong ("-") dan akun `saybread` belum ada.

- **Login:** kolom "NIK / Username" dan kotak **Ingat saya** (sesi 30 hari, cookie menetap; tanpa centang: 12 jam, hilang saat browser ditutup).
- **Daftar toko dari tabel `toko`:** filter KODE/TOKO (Perform Toko) serta BAS/BASTR/AM/AS (Monitor Area) tidak lagi menunggu data Stock.
- **"Diperbarui":** dicatat di `data_updates` setiap impor/ubah/hapus data dan setiap Refresh. Data yang diunggah *sebelum* tahap ini belum
  tercatat: tekan **Refresh** sekali (atau unggah data baru) agar waktunya muncul.
- **Rank:** penjumlahan per cabang/PNL/BAS/BASTR/AM/AS kini dikerjakan di database (hanya ribuan baris ringkasan yang dikirim, bukan ratusan ribu baris
  harian), dan toko dicocokkan lewat `norm(kode)` sehingga spasi/huruf berbeda pada kode tidak membuat baris bulan baru terlewat.
  Kode toko juga dipangkas dari spasi saat diimpor. Bila SQL agregasi gagal, otomatis memakai cara lama.
- Tombol "Admin" diganti **User**; judul menjadi **Performance Say Bread**; "Admin Pusat" menjadi **Admin Utama**.

Bila bulan berjalan di Rank masih kosong, jalankan di SQL Editor TiDB untuk melihat apakah datanya ada di tabel ringkasan:
```sql
SELECT DATE_FORMAT(tanggal,'%Y-%m') AS bln, COUNT(*) AS baris, COUNT(DISTINCT tanggal) AS hari, SUM(qty) AS qty FROM mv_tgl GROUP BY 1 ORDER BY 1;
SELECT DATE_FORMAT(tanggal,'%Y-%m') AS bln, COUNT(*) AS baris, COUNT(DISTINCT tanggal) AS hari, SUM(sales_qty) AS qty FROM sales_toko GROUP BY 1 ORDER BY 1;
```

## Daftar akun & reset password (tahap 1d)

**Jalankan `migrasi-1d.sql` di TiDB SEBELUM deploy** (membuat tabel `registrations` dan `reset_requests`).
Bila lupa, login tetap berjalan, tetapi Daftar/Lupa password akan gagal dan lencana Admin tidak muncul.

Alur:
1. Calon pengguna menekan **Daftar akun** di halaman masuk, mengisi NIK, nama, jabatan, area BAM, (opsional) WhatsApp, dan password pilihannya.
   Jabatan Admin tidak bisa dipilih sendiri. Isian jabatan dan area hanya *permintaan*.
2. Admin Pusat membuka **Admin → Pendaftaran** (lencana merah menunjukkan jumlahnya), memeriksa, memperbaiki jabatan dan area bila perlu
   (area ditebak otomatis dari teks yang ditulis pendaftar), lalu **Setujui** atau **Tolak** (dengan alasan).
3. Sebelum disetujui, pendaftar yang mencoba masuk melihat "menunggu verifikasi" (hanya bila passwordnya cocok). Setelah disetujui, ia masuk dengan password pilihannya sendiri.
4. **Lupa password**: pengguna mengirim NIK (+ WhatsApp). Tidak ada password yang berubah. Admin Pusat membuka **Admin → Reset password**,
   menekan **Buat password sementara**, lalu menyampaikannya langsung. Pengguna wajib menggantinya saat masuk.

Keamanan: jawaban "lupa password" selalu sama untuk NIK terdaftar maupun tidak; antrean pendaftaran dibatasi 300; password pendaftar disimpan sebagai hash.
Disarankan menambah aturan *Rate Limiting* Cloudflare untuk `/api/auth/register` dan `/api/auth/reset-request`.

Tampilan: setelah masuk, pengguna langsung ke halaman utama (data sudah dibatasi di server sesuai area). Nama, **Ganti password**, dan **Keluar**
ada di menu pengguna (pojok kanan atas header). Chip cakupan di header tetap bisa dipakai untuk mempersempit ke BAM/cabang tertentu.

## Hak akses

| Jabatan | Data yang terlihat | Boleh ubah data | Kelola pengguna | Ubah Rank BAS |
|---|---|---|---|---|
| Admin Utama (`ADMIN_PUSAT`) | semua | semua tabel | ya | ya |
| Administrator | semua | semua tabel | ya, kecuali akun Admin Utama | **tidak** (dibuat tidak terlihat) |
| Admin Koorbam | BAM dalam areanya | tabel data di areanya | tidak | tidak |
| Koorbam | BAM dalam areanya | tidak | tidak | tidak |
| BAM / BAS / BASTR | BAM dalam areanya | tidak | tidak | tidak |

Administrator: akun bawaan `saybread` / `saybread4321` dibuat oleh `migrasi-1e.sql` (**segera ganti password**).
Pembatasan Rank BAS sengaja tidak dijelaskan di layar: kontrol edit tidak muncul, dan jika fungsinya dipanggil langsung, server menjawab
seolah fungsi itu tidak ada. Administrator juga tidak bisa membuat, mengubah, atau mereset akun Admin Utama, atau menaikkan akun
jadi Admin Utama (kalau bisa, pembatasan tadi mudah dilewati).

"Area" = daftar BAM di kolom `users.bam_scope`, diisi Admin Pusat. Pembatasan dilakukan di server
(`functions/_lib/scope.js`), bukan di browser. Area kosong = tidak ada data.

## Pemasangan

1. **TiDB Cloud**: buat cluster Starter (region Singapore). Jalankan `schema.sql` di SQL Editor.
   Lalu cek zona waktu: `SELECT @@time_zone, NOW(), UTC_TIMESTAMP();` — NOW() dan UTC_TIMESTAMP() harus sama.
2. **Admin Pusat pertama**: `node scripts/seed-admin.mjs --nik <NIK> --nama "<Nama>"`,
   tempel SQL hasilnya ke SQL Editor, catat password sementaranya.
3. **Folder proyek**: letakkan `index.html` dan `_headers` Anda di sebelah folder `functions/` dan `package.json`.
   Jalankan `npm install @tidbcloud/serverless`, lalu commit `package.json` dan `package-lock.json`.
4. **Cloudflare Pages** → Settings → Variables and Secrets (jenis Secret):
   - `DATABASE_URL` = `mysql://USER:PASSWORD@HOST/dashboard` (dari tombol Connect di TiDB Cloud)
   - `PBKDF2_ITER` (opsional, 10000–100000; bawaan 100000)
5. Deploy, lalu coba:
   ```
   curl -i -X POST https://<situs>/api/auth/login -H "Content-Type: application/json" \
        -d '{"nik":"<NIK>","password":"<password sementara>"}'
   ```

## Yang sudah ada (tahap 1b)
- Tampilan (`index.html`): login NIK, ganti password wajib, tombol **Admin** = Kelola Pengguna (Admin Pusat), tombol Keluar.
- `POST /api/auth/login`, `logout`, `change-password`, `GET /api/auth/me`
- `GET/POST /api/admin/users` — buat, ubah (jabatan/area/aktif), reset password (khusus Admin Pusat)
- `POST /api/rpc/<nama>` — pengganti RPC Supabase. Sudah ada: `getorg getbam getpnlcabang getplu getcabmeta getmeta getrows
  getstockfd getexcelfd gettanggal gettanggalcab gettglmentah getbasdata getbasdataitem getrankcab getmonitor getmonitorcab
  gettrend gethistori gethistory getbudged getbudovr getgempar` dan `adminrefresh` (isi ulang tabel `mv_*`, 7 langkah).
- Password: PBKDF2-SHA256 + salt per pengguna; kunci 15 menit setelah 5x salah; sesi 12 jam (cookie HttpOnly);
  password sementara wajib diganti saat login pertama; semua aksi tercatat di `audit_log`.

## Admin data (tahap 1c)
`adminlist admincount admininfo adminupdate admindelete admindeleterow adminimport`, `savebudovr saverankovr`,
`getgemparlist savegempar deletegempar gemparlist gemparsave gempardelete` — posisi argumen sama dengan versi Supabase.

| Fungsi | Siapa |
|---|---|
| admin data + `savebudovr` | Admin Pusat (semua tabel) dan Admin Koorbam (hanya BAM di areanya; tabel `item` khusus Pusat) |
| Gempar, `saverankovr` | Admin Pusat |

Perbedaan dari versi Postgres yang perlu diketahui:
- **Tanpa transaksi.** Bila impor berhenti di tengah, jalankan ulang dengan mode "Tambah / perbarui" (upsert aman diulang).
  Pada tabel tanpa kunci unik (`stock_toko`, `budged`, `trend`) mode "Ganti" yang terputus lalu diulang bisa menimbulkan baris ganda —
  untuk tabel itu, ulangi dengan "Tambah / perbarui", yang menghapus kunci lama lebih dulu.
- `fixKode()` (pengganti trigger `trg_fix_kode`) dipakai pada semua tabel yang punya kolom `kode`: "7-Feb" -> "FEB7".
- Jumlah baru/diubah dihitung lewat query hitung sebelum insert (bukan "rows affected").
- Baris kembar dalam satu kiriman: yang terakhir menang.
- Edit budged (`savebudovr`) kini butuh login admin; sebelumnya siapa pun bisa.

## Urutan upload data baru
1. `toko` -> 2. `item` -> 3. `modis` -> 4. `budged` -> 5. `sales_toko` -> 6. `stock_toko` -> 7. `stock` -> 8. `sales_item` -> 9. `trend`
(`pnl_cabang`, `sales_kode_ref` belum punya jalur upload di tampilan; isi lewat SQL/Import TiDB Cloud bila perlu.)
Setelah selesai, tekan **Refresh** (7 langkah) supaya tabel `mv_*` terisi. Admin Koorbam hanya bisa mengunggah data
tabel lain setelah `toko` untuk BAM-nya ada.

## Belum ada
- Telegram (Worker dengan Cron Trigger + token bot sebagai Secret)
- Pemindahan `pnl_cabang`, `sales_kode_ref`, `rank_override`, `budged_override` bila ingin membawa data lama

## Catatan
- PBKDF2 butuh waktu CPU. Jika Cloudflare menolak karena batas CPU paket gratis, turunkan `PBKDF2_ITER`
  atau pakai paket Workers berbayar.
- Disarankan menambah aturan *Rate Limiting* Cloudflare untuk `/api/auth/login`.
