import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { refreshStep, STOCK_LAST_SQL, STOCK_LAST_DDL, STOCK_WINDOW_DAYS } from '../functions/_lib/handlers/refresh.js';
import { handlers } from '../functions/_lib/handlers/index.js';
import { stockTglLabel, kelompokTanggal } from '../functions/_lib/handlers/read.js';

// ---- 1. Pemilihan tanggal per toko: SQL ASLI dari refresh.js dijalankan di SQLite (hanya DATE_SUB diterjemahkan) ----------------
const toSqlite = (sql) => sql.replace(/DATE_SUB\((.+?), INTERVAL (\d+) DAY\)/, "date($1, '-$2 day')");

function seed(rows) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE stock (tanggal TEXT, kode TEXT, plu TEXT, stock_qty INT)');
  raw.exec('CREATE TABLE mv_stock_last (kode TEXT PRIMARY KEY, tgl TEXT)');
  const ins = raw.prepare('INSERT INTO stock VALUES (?,?,?,?)');
  for (const r of rows) ins.run(...r);
  raw.exec(toSqlite(STOCK_LAST_SQL));
  const last = Object.fromEntries(raw.prepare('SELECT kode, tgl FROM mv_stock_last ORDER BY kode').all().map((r) => [r.kode, r.tgl]));
  return { raw, last };
}

test('jendela stock = 3 hari (tanggal terbaru dihitung 1 hari)', () => {
  assert.equal(STOCK_WINDOW_DAYS, 3);
  assert.match(STOCK_LAST_SQL, /INTERVAL 2 DAY/);
  assert.match(STOCK_LAST_DDL, /PRIMARY KEY \(kode\)/);
});

test('tiap toko memakai tanggal stock terbaru MILIKNYA; yang lebih tua dari jendela tidak dipakai', () => {
  const { raw, last } = seed([
    ['2026-12-02', 'A', 'P1', 5], ['2026-12-01', 'A', 'P1', 9],            // A: sudah ada 2 Des -> 2 Des
    ['2026-12-01', 'B', 'P1', 7], ['2026-12-01', 'B', 'P2', 3],            // B: belum -> tetap 1 Des
    ['2026-11-30', 'C', 'P1', 4],                                          // C: batas jendela (30 Nov..2 Des) -> masih dipakai
    ['2026-11-29', 'D', 'P1', 8],                                          // D: 4 hari lalu -> tidak dipakai
    ['2026-11-29', 'E', 'P1', 1], ['2026-12-01', 'E', 'P1', 2],            // E: ada yang lebih baru di jendela -> 1 Des
  ]);
  assert.deepEqual(last, { A: '2026-12-02', B: '2026-12-01', C: '2026-11-30', E: '2026-12-01' });
  const rows = raw.prepare('SELECT st.kode, st.plu, st.tanggal, st.stock_qty FROM mv_stock_last lt JOIN stock st ON st.kode = lt.kode AND st.tanggal = lt.tgl ORDER BY st.kode, st.plu').all()
    .map((r) => [r.kode, r.plu, r.tanggal, r.stock_qty]);
  assert.deepEqual(rows, [['A', 'P1', '2026-12-02', 5], ['B', 'P1', '2026-12-01', 7], ['B', 'P2', '2026-12-01', 3], ['C', 'P1', '2026-11-30', 4], ['E', 'P1', '2026-12-01', 2]]);
});

test('tanpa unggahan sebagian (semua toko di tanggal yang sama) hasilnya sama dengan perilaku lama', () => {
  const { last } = seed([['2026-12-01', 'A', 'P', 1], ['2026-12-01', 'B', 'P', 1]]);
  assert.deepEqual(last, { A: '2026-12-01', B: '2026-12-01' });
});

test('tabel stock kosong: tidak ada baris dan tidak error', () => {
  assert.deepEqual(seed([]).last, {});
});

// ---- 2. Alur refresh langkah stock ------------------------------------------------------------------------------------------
const clean = (s) => s.replace(/\s+/g, ' ').trim();
function mockDb(queryFn = () => []) {
  const calls = [];
  return { calls, async query(sql, a = []) { calls.push({ q: clean(sql) }); return queryFn(clean(sql), a); }, async exec(sql, a = []) { calls.push({ s: clean(sql), a }); } };
}

test('refresh stock: mv_stock_last dibangun SEBELUM mv_stock_idx dikosongkan dan diisi', async () => {
  const db = mockDb();
  await refreshStep(db, 6, 0);
  const ex = db.calls.filter((c) => c.s).map((c) => c.s);
  const at = (re) => ex.findIndex((x) => re.test(x));
  const [ddl, trLast, insLast, trIdx, insIdx] = [/^CREATE TABLE IF NOT EXISTS mv_stock_last/, /^TRUNCATE TABLE mv_stock_last$/, /^INSERT INTO mv_stock_last/, /^TRUNCATE TABLE mv_stock_idx$/, /^INSERT INTO mv_stock_idx/].map(at);
  assert.ok(ddl >= 0 && ddl < trLast && trLast < insLast && insLast < trIdx && trIdx < insIdx, JSON.stringify([ddl, trLast, insLast, trIdx, insIdx]));
  // bagian berikutnya tidak membangun ulang mv_stock_last
  const db2 = mockDb();
  await refreshStep(db2, 6, 3);
  assert.equal(db2.calls.filter((c) => c.s && /mv_stock_last/.test(c.s) && !/JOIN mv_stock_last|FROM mv_stock_last/.test(c.s)).length, 0);
});

test('refresh stock: query pengisi memakai tanggal per toko (bukan satu MAX(tanggal) untuk semua) dan memilah bagian per kode', async () => {
  const db = mockDb();
  await refreshStep(db, 6, 3);
  const q = db.calls.map((c) => c.s).find((s) => s && /^INSERT INTO mv_stock_idx/.test(s));
  assert.match(q, /FROM mv_stock_last lt JOIN stock st ON st\.kode = lt\.kode AND st\.tanggal = lt\.tgl/);
  assert.match(q, /FROM mv_stock_last l2 JOIN stock sx ON sx\.kode = l2\.kode AND sx\.tanggal = l2\.tgl/);   // QPD memakai himpunan toko yang sama
  assert.match(q, /MOD\(CRC32\(lt\.kode\), 8\) = 3/);
  assert.match(q, /MOD\(CRC32\(l2\.kode\), 8\) = 3/);
  assert.doesNotMatch(q, /tanggal = \(SELECT MAX\(tanggal\) FROM stock\)/);
});

test('refresh stock: sidik jari mencakup seluruh data jendela; bila sama, langkah dilewati tanpa menyentuh mv_stock_last', async () => {
  const fpRow = { a: 'x', b: '1', c: '1', d: '2026-12-02', e: '1' };
  const mk = () => mockDb((s) => (/AS a, \(SELECT/.test(s) && /INTERVAL 2 DAY/.test(s) ? [fpRow] : /^SELECT v FROM mv_meta/.test(s) ? [{ v: 'x#1#1#2026-12-02#1' }] : []));
  const db = mk();
  assert.deepEqual(await refreshStep(db, 6, 0), { next: null, total: 1 });
  assert.equal(db.calls.filter((c) => c.s && /mv_stock_last|mv_stock_idx/.test(c.s)).length, 0);
  assert.ok(db.calls.some((c) => c.q && /CRC32\(CONCAT_WS\('\|', tanggal, kode, plu, jenis, stock_qty\)\)/.test(c.q)), 'tanggal ikut dalam sidik jari');
  const db2 = mk();
  assert.equal((await refreshStep(db2, 6, 0, true)).next, 1);       // force: tetap hitung ulang
});

// ---- 3. Sisi baca ---------------------------------------------------------------------------------------------------------
test('stockTglLabel: satu tanggal tetap polos; campuran menyebut tanggal terbaru + tanggal lain', () => {
  assert.equal(stockTglLabel(['2026-12-01', '2026-12-01'], 'x'), '01/12/2026');
  assert.equal(stockTglLabel(['2026-12-01', '2026-12-02', '2026-12-02'], 'x'), '02/12/2026 (sebagian toko memakai 01/12/2026)');
  assert.equal(stockTglLabel(['2026-11-30', '2026-12-02', '2026-12-01'], 'x'), '02/12/2026 (sebagian toko memakai 01/12/2026, 30/11/2026)');
  assert.equal(stockTglLabel([], '01/12/2026'), '01/12/2026');
  assert.equal(stockTglLabel(null, null), null);
});

test('kelompokTanggal: kelompok per tanggal; tanpa peta -> semua pakai tanggal terbaru; toko di luar jendela dilewati', () => {
  const last = new Map([['A', '2026-12-02'], ['B', '2026-12-01'], ['C', '2026-12-02']]);
  assert.deepEqual([...kelompokTanggal(['A', 'B', 'C', 'Z'], last, '2026-12-02')], [['2026-12-02', ['A', 'C']], ['2026-12-01', ['B']]]);
  assert.deepEqual([...kelompokTanggal(['A', 'B'], null, '2026-12-02')], [['2026-12-02', ['A', 'B']]]);
  assert.deepEqual([...kelompokTanggal(['A'], null, '')], []);
});

const PUSAT = { jabatan: 'ADMIN_PUSAT', bam_scope: null };
function readDb({ last, stockMax = '2026-12-02' }) {
  const STOCK = [['2026-12-02', 'S1', 'P1', 5], ['2026-12-01', 'S1', 'P1', 99], ['2026-12-01', 'S2', 'P1', 7]];
  const queries = [];
  return {
    queries,
    async exec() {},
    async query(sql, a = []) {
      const s = clean(sql);
      queries.push([s, a]);
      if (/FROM mv_stock_last/.test(s)) { if (last instanceof Error) throw last; return last; }
      if (/MAX\(created_at\) AS u, MAX\(tanggal\) AS t FROM stock/.test(s)) return [{ u: '2026-12-02 03:00:00', t: stockMax }];
      if (/SELECT MAX\(tanggal\) AS d FROM stock/.test(s)) return [{ d: stockMax }];
      if (/SELECT MAX\(tanggal\) AS m FROM sales_toko/.test(s)) return [{ m: '2026-12-01' }];
      if (/FROM toko/.test(s)) return [{ kode: 'S1', toko: 'Toko 1', cabang: 'C', cab_pnl: 'P', bam: 'BAM1' }, { kode: 'S2', toko: 'Toko 2', cabang: 'C', cab_pnl: 'P', bam: 'BAM1' }];
      if (/FROM item/.test(s)) return [{ kirim: 'K1', plu: 'P1', plu_jual: 'PJ1', deskripsi: 'Roti' }];
      if (/FROM stock WHERE tanggal = \?/.test(s)) return STOCK.filter((r) => r[0] === a[0] && a.slice(1).includes(r[1])).map((r) => ({ kode: r[1], plu: r[2], q: r[3] }));
      return [];
    },
  };
}
const cellsOf = (r) => r.cells.map((c) => c.join(':')).sort();

test('JFA (getexcelfd): toko yang belum punya 2 Des memakai stock 1 Des, toko yang sudah punya memakai 2 Des', async () => {
  const last = [{ kode: 'S1', tgl: '2026-12-02' }, { kode: 'S2', tgl: '2026-12-01' }];
  const r = await handlers.getexcelfd.run({ db: readDb({ last }), user: PUSAT }, ['BAM1']);
  assert.equal(r.tgl, '2026-12-02');
  assert.deepEqual(cellsOf(r), ['S1:P1:5:0', 'S2:P1:7:0']);          // S1 = 5 (2 Des, bukan 99 dari 1 Des), S2 = 7 (1 Des)
});

test('JFA (getexcelfd): tabel mv_stock_last belum ada/kosong -> perilaku lama (semua toko memakai tanggal terbaru)', async () => {
  for (const last of [new Error("Table 'mv_stock_last' doesn't exist"), []]) {
    const r = await handlers.getexcelfd.run({ db: readDb({ last }), user: PUSAT }, ['BAM1']);
    assert.equal(r.tgl, '2026-12-02');
    assert.deepEqual(cellsOf(r), ['S1:P1:5:0']);                     // S2 tidak punya 2 Des -> tidak ada, seperti sebelumnya
  }
});

test('getmeta: label Stock Update Tgl menyebut tanggal campuran; tetap polos bila seragam atau tabel belum ada', async () => {
  const meta = (last) => handlers.getmeta.run({ db: readDb({ last }), user: PUSAT }, []);
  assert.equal((await meta([{ kode: 'S1', tgl: '2026-12-02' }, { kode: 'S2', tgl: '2026-12-01' }])).tgl, '02/12/2026 (sebagian toko memakai 01/12/2026)');
  assert.equal((await meta([{ kode: 'S1', tgl: '2026-12-02' }, { kode: 'S2', tgl: '2026-12-02' }])).tgl, '02/12/2026');
  assert.equal((await meta(new Error('no table'))).tgl, '02/12/2026');
  assert.equal((await meta([])).tgl, '02/12/2026');
});
