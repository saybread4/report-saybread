// Waktu terakhir data diperbarui (untuk chip "Diperbarui ..." di header) DAN dasar "versi data" untuk cache hasil baca.
// Tabel data_updates dibuat otomatis bila belum ada. (Dulu tabel ini hanya dibuat oleh migrasi-1e.sql; di database baru yang dibuat dari
// schema.sql tabelnya tidak ada, sehingga cache baca tidak pernah aktif dan setiap halaman menjalankan ulang query berat -> RU boros.)
export const DATA_UPDATES_DDL = 'CREATE TABLE IF NOT EXISTS data_updates (nama VARCHAR(60) NOT NULL, updated_at DATETIME NOT NULL, PRIMARY KEY (nama))';
let READY = false;
export async function ensureDataUpdates(db) {
  if (READY) return;
  try {
    await db.exec(DATA_UPDATES_DDL);
    await db.exec("INSERT IGNORE INTO data_updates (nama, updated_at) VALUES ('init', UTC_TIMESTAMP())");   // agar versi data tidak kosong
    READY = true;
  } catch (e) { console.error('data_updates belum bisa dibuat', e && e.message); }
}
export const _resetForTest = () => { READY = false; };

// Dicatat setiap kali ada impor/ubah/hapus data atau Refresh. Gagal mencatat TIDAK boleh menggagalkan operasi utamanya.
export async function touchUpdated(db, nama) {
  const sql = 'INSERT INTO data_updates (nama, updated_at) VALUES (?, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE updated_at = UTC_TIMESTAMP()';
  try { await db.exec(sql, [nama]); }
  catch (e) {
    try { await ensureDataUpdates(db); await db.exec(sql, [nama]); } catch (e2) { console.error('data_updates gagal dicatat', e2); }
  }
}

// Waktu (UTC) paling baru dari semua pencatatan nyata (bukan 'cache'/'init'), atau null.
export async function lastUpdated(db) {
  try {
    const r = await db.query("SELECT MAX(updated_at) AS u FROM data_updates WHERE nama NOT IN ('cache', 'init')");
    return (r[0] && r[0].u) || null;
  } catch (e) {
    return null;
  }
}
