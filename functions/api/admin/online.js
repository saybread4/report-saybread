// Siapa yang sedang masuk / membuka web — Admin Utama & Administrator.
//   GET /api/admin/online
//   -> { now, onlineMinutes, users: [{nik, nama, jabatan, label, sessions, last_seen, online}] }
// "online"  = terakhir terlihat <= ONLINE_MINUTES menit lalu (tab terbuka & terlihat).
// Sisanya   = masih punya sesi masuk yang berlaku tetapi tidak aktif (tab ditutup/di-background).
// Administrator tidak melihat akun Admin Utama (sama seperti daftar pengguna).
import { getDb } from '../../_lib/db.js';
import { json, errorResponse, HttpError } from '../../_lib/http.js';
import { requireUser, isUtama, LABEL, ONLINE_MINUTES, ensureSeenColumn } from '../../_lib/auth.js';

const SQL = `SELECT u.nik, u.nama, u.jabatan, COUNT(*) AS sessions, MAX(s.last_seen) AS last_seen,
                    MAX(s.created_at) AS login_at,
                    MAX(s.last_seen IS NOT NULL AND s.last_seen > DATE_SUB(UTC_TIMESTAMP(), INTERVAL ? MINUTE)) AS online
               FROM sessions s JOIN users u ON u.nik = s.nik
              WHERE s.expires_at > UTC_TIMESTAMP() AND u.aktif = 1
              GROUP BY u.nik, u.nama, u.jabatan`;

export async function handle({ request }, db) {
  const me = await requireUser(db, request, { need: 'pusat' });
  let rows;
  try { rows = await db.query(SQL, [ONLINE_MINUTES]); }
  catch (e) {
    if (!(await ensureSeenColumn(db))) throw new HttpError(500, 'Kolom pemantau online belum bisa dibuat. Jalankan migrasi-online.sql.');
    rows = await db.query(SQL, [ONLINE_MINUTES]);
  }
  const users = rows
    .filter((r) => isUtama(me) || r.jabatan !== 'ADMIN_PUSAT')
    .map((r) => ({
      nik: r.nik, nama: r.nama, jabatan: r.jabatan, label: LABEL[r.jabatan] || r.jabatan,
      sessions: Number(r.sessions) || 0, last_seen: r.last_seen || null, login_at: r.login_at || null,
      online: Number(r.online) === 1,
    }))
    .sort((a, b) => Number(b.online) - Number(a.online) || String(b.last_seen || b.login_at || '').localeCompare(String(a.last_seen || a.login_at || '')));
  return json({ onlineMinutes: ONLINE_MINUTES, users });
}

export async function onRequestGet(ctx) {
  try { return await handle(ctx, await getDb(ctx.env)); } catch (e) { return errorResponse(e); }
}
