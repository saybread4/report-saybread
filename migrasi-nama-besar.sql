-- Opsional, sekali jalan: ubah nama pengguna & pendaftaran yang sudah ada menjadi HURUF BESAR.
-- Akun/pendaftaran baru otomatis huruf besar oleh aplikasi. Tampilan daftar pengguna sudah huruf besar walau belum dijalankan.
UPDATE users SET nama = UPPER(nama);
UPDATE registrations SET nama = UPPER(nama);
