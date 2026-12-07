-- Pemantau "Sedang online" + hapus akun. Opsional: aplikasi membuat kolom ini sendiri saat pertama dipakai.
-- Jalankan manual hanya bila akun database aplikasi tidak boleh ALTER TABLE.
ALTER TABLE sessions ADD COLUMN last_seen DATETIME NULL;
