// Halaman "Cek Data": rekap per tanggal dari tabel MENTAH sales_toko (bukan tabel ringkasan mv_*),
// supaya angkanya bisa dicocokkan dengan file asli di komputer dan terlihat bila ada tanggal / toko yang kurang.
//
//   admincekdata  [dari, sampai]   -> khusus 'pusat' (Admin Utama + Administrator)
//
// Penghematan RU TiDB: hanya membaca rentang tanggal yang diminta (kunci utama sales_toko = tanggal, kode, jadi jadi range scan),
// tidak lewat cache (data harus selalu yang terbaru), dan rentang dibatasi MAX_HARI.
import { HttpError } from '../http.js';
import { ymd, rnd } from '../ks.js';
import { num } from '../util.js';

const MAX_HARI = 400;
const MAX_KOSONG = 200;
const bad = (msg) => new HttpError(400, msg, 'BAD_REQUEST');

function parseDate(v, nama) {
  const s = String(v == null ? '' : v).trim();   // tidak dipotong: isian dengan sisa karakter ditolak, bukan diam-diam dipakai sebagian
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T00:00:00Z') : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw bad(`Tanggal ${nama} tidak valid.`);
  return s;
}
const addDays = (s, n) => new Date(new Date(s + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const selisihHari = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

// Tanggal yang tidak punya baris sama sekali di antara tanggal pertama dan terakhir yang ADA datanya.
// (Tanggal sebelum data pertama / sesudah data terakhir tidak dianggap kurang: bisa jadi memang belum diunggah.)
export function tanggalKosong(adaTanggal) {
  const ada = [...new Set(adaTanggal)].sort();
  if (ada.length < 2) return [];
  const has = new Set(ada), out = [];
  const n = selisihHari(ada[0], ada[ada.length - 1]);
  for (let i = 1; i < n && out.length < MAX_KOSONG; i++) {
    const d = addDays(ada[0], i);
    if (!has.has(d)) out.push(d);
  }
  return out;
}

export async function cekData(db, a) {
  const lim = await db.query('SELECT MIN(tanggal) AS mn, MAX(tanggal) AS mx FROM sales_toko');
  const mn = ymd(lim[0] && lim[0].mn), mx = ymd(lim[0] && lim[0].mx);
  if (!mx) return { dari: '', sampai: '', min: '', max: '', rows: [], kosong: [], total: [0, 0, 0, 0, 0] };

  const hasA = (i) => a[i] != null && String(a[i]).trim() !== '';
  // Tanpa rentang: awal bulan dari tanggal data TERAKHIR sampai tanggal data terakhir (bukan hari ini: unggahan bisa tertinggal).
  const sampai = hasA(1) ? parseDate(a[1], 'akhir') : mx;
  const dari = hasA(0) ? parseDate(a[0], 'awal') : (hasA(1) ? sampai.slice(0, 8) + '01' : mx.slice(0, 8) + '01');
  if (dari > sampai) throw bad('Tanggal awal tidak boleh setelah tanggal akhir.');
  if (selisihHari(dari, sampai) + 1 > MAX_HARI) throw bad(`Rentang terlalu panjang (maksimal ${MAX_HARI} hari).`);

  const rs = await db.query(
    `SELECT tanggal, COUNT(*) AS toko, SUM(produksi) AS prod, SUM(sales_qty) AS sq, SUM(sales_rp) AS sr, SUM(ba_qty) AS bq, SUM(ba_rp) AS br
       FROM sales_toko WHERE tanggal >= ? AND tanggal <= ? GROUP BY tanggal ORDER BY tanggal`, [dari, sampai]);

  const total = [0, 0, 0, 0, 0];
  const rows = rs.map((r) => {
    const v = [rnd(num(r.prod), 2), num(r.sq), num(r.sr), num(r.bq), num(r.br)];
    v.forEach((x, i) => { total[i] += x; });
    return [ymd(r.tanggal), num(r.toko), ...v];
  });
  total[0] = rnd(total[0], 2);
  return { dari, sampai, min: mn, max: mx, rows, kosong: tanggalKosong(rows.map((r) => r[0])), total };
}

export const cekHandlers = {
  admincekdata: { need: 'pusat', run: ({ db }, a) => cekData(db, Array.isArray(a) ? a : []) },
};
