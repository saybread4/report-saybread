-- Hemat RU TiDB (tahap 1p). Jalankan di SQL Editor TiDB Cloud. Semuanya aman diulang.
-- 1) Tabel versi data & cache. Tanpa data_updates, cache hasil baca TIDAK PERNAH aktif (penyebab utama RU boros).
CREATE TABLE IF NOT EXISTS data_updates (nama VARCHAR(60) NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (nama));
INSERT INTO data_updates (nama, updated_at) VALUES ('init', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE updated_at = UTC_TIMESTAMP();
CREATE TABLE IF NOT EXISTS read_cache (k VARCHAR(64) NOT NULL, part INT NOT NULL, n INT NOT NULL, body MEDIUMTEXT, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (k, part));

-- 2) Index ganda: tiap index menambah biaya TULIS setiap baris yang masuk. Dua index di bawah adalah awalan dari index lain,
--    jadi query yang sama tetap memakai index yang tersisa. Jalankan satu per satu; bila "doesn't exist", abaikan.
ALTER TABLE stock DROP INDEX idx_stock_tanggal;   -- sudah tercakup uq_stock_tanggal_kode_plu (tanggal, kode, plu)
ALTER TABLE stock DROP INDEX idx_stock_kode;      -- sudah tercakup idx_stock_kode_tanggal (kode, tanggal)
ALTER TABLE trend DROP INDEX idx_trend_periode;   -- sudah tercakup uq_trend_tahun_bulan_kode (tahun, bulan, kode)

-- 3) Skrip Python/bot yang mengisi data langsung ke TiDB: tambahkan baris ini di akhir proses agar cache lama dibuang (tanpa ini cache bertahan maks. 6 jam):
-- INSERT INTO data_updates (nama, updated_at) VALUES ('import', UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE updated_at = UTC_TIMESTAMP();

-- 4) Tahap 1q (tulis harian lebih ringan): tidak ada perintah wajib. Tabel mv_stock_dict dibuat otomatis saat Perbarui Dashboard.
--    Versi baru dipakai otomatis begitu stock hari berikutnya diunggah. Bila ingin langsung sekarang (hanya langkah stock yang dihitung ulang), jalankan ini lalu tekan Perbarui Dashboard (tanpa Shift):
-- DELETE FROM mv_meta WHERE k = 'stock_fp';
