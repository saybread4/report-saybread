import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fakeDb, makeUser, req, cookieOf } from './fakedb.mjs';
import { errorResponse } from '../functions/_lib/http.js';
import * as login from '../functions/api/auth/login.js';
import * as rpc from '../functions/api/rpc/[fn].js';
import { cekData, tanggalKosong } from '../functions/_lib/handlers/cekdata.js';
import { handlers } from '../functions/_lib/handlers/index.js';

function sqliteDb() {
  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE sales_toko (tanggal TEXT, kode TEXT, produksi REAL, sales_qty INT, sales_rp INT, margin INT, ba_qty INT, ba_rp INT)');
  const ins = raw.prepare('INSERT INTO sales_toko VALUES (?,?,?,?,?,?,?,?)');
  // 1 Nov: 3 toko, 2 Nov: 3 toko, 3 Nov: TIDAK ADA, 4 Nov: hanya 1 toko, 5 Des: 2 toko
  const D = [
    ['2026-11-01', 'A', 10.5, 5, 50000, 1, 1, 10000], ['2026-11-01', 'B', 20, 7, 70000, 1, 0, 0], ['2026-11-01', 'C', 0.25, 1, 9999, 1, 2, 500],
    ['2026-11-02', 'A', 11, 6, 60000, 1, 0, 0], ['2026-11-02', 'B', 12, 6, 60000, 1, 0, 0], ['2026-11-02', 'C', 13, 6, 60000, 1, 0, 0],
    ['2026-11-04', 'A', 5, 2, 20000, 1, 0, 0],
    ['2026-12-05', 'A', 1, 1, 1000, 1, 0, 0], ['2026-12-05', 'B', 1, 1, 1000, 1, 0, 0],
  ];
  for (const r of D) ins.run(...r);
  return { async query(sql, a = []) { return raw.prepare(sql).all(...a).map((r) => ({ ...r })); } };
}

test('cekData: rekap per tanggal = jumlah semua toko, urut tanggal, plus total', async () => {
  const db = sqliteDb();
  const r = await cekData(db, ['2026-11-01', '2026-11-30']);
  assert.deepEqual(r.rows, [
    ['2026-11-01', 3, 30.75, 13, 129999, 3, 10500],
    ['2026-11-02', 3, 36, 18, 180000, 0, 0],
    ['2026-11-04', 1, 5, 2, 20000, 0, 0],
  ]);
  assert.deepEqual(r.total, [71.75, 33, 329999, 3, 10500]);
  assert.deepEqual([r.dari, r.sampai, r.min, r.max], ['2026-11-01', '2026-11-30', '2026-11-01', '2026-12-05']);
});

test('cekData: tanggal yang tidak punya data di antara tanggal pertama dan terakhir ditandai kosong', async () => {
  const r = await cekData(sqliteDb(), ['2026-11-01', '2026-11-30']);
  assert.deepEqual(r.kosong, ['2026-11-03']);
  const semua = await cekData(sqliteDb(), ['2026-11-01', '2026-12-05']);
  // 1 Nov..5 Des = 35 hari; ada data di 1, 2, 4 Nov dan 5 Des -> hari di antaranya tanpa data: 3 Nov + 5 Nov..4 Des (30) = 31
  assert.equal(semua.kosong.length, 31);
  assert.equal(semua.kosong[0], '2026-11-03');
  assert.equal(semua.kosong.at(-1), '2026-12-04');
});

test('tanggalKosong: tidak menandai tanggal sebelum data pertama / sesudah data terakhir', () => {
  assert.deepEqual(tanggalKosong(['2026-11-03', '2026-11-04', '2026-11-06']), ['2026-11-05']);
  assert.deepEqual(tanggalKosong(['2026-11-03']), []);
  assert.deepEqual(tanggalKosong([]), []);
  assert.deepEqual(tanggalKosong(['2026-11-06', '2026-11-03', '2026-11-03']), ['2026-11-04', '2026-11-05']);   // urutan & duplikat tidak masalah
});

test('cekData: tanpa rentang = awal bulan dari tanggal data TERAKHIR sampai tanggal data terakhir', async () => {
  const r = await cekData(sqliteDb(), []);
  assert.deepEqual([r.dari, r.sampai], ['2026-12-01', '2026-12-05']);
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.rows[0], ['2026-12-05', 2, 2, 2, 2000, 0, 0]);
});

test('cekData: tabel kosong tidak error', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec('CREATE TABLE sales_toko (tanggal TEXT, kode TEXT, produksi REAL, sales_qty INT, sales_rp INT, margin INT, ba_qty INT, ba_rp INT)');
  const db = { async query(sql, a = []) { return raw.prepare(sql).all(...a).map((r) => ({ ...r })); } };
  const r = await cekData(db, []);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.total, [0, 0, 0, 0, 0]);
});

test('cekData: masukan tidak valid ditolak (400), bukan masuk ke SQL', async () => {
  const db = sqliteDb();
  for (const a of [['bukan-tanggal', '2026-11-30'], ['2026-11-01', "2026-11-30' OR 1=1 --"], ['2026-02-31', '2026-03-01'], ['2026-11-30', '2026-11-01'], ['2020-01-01', '2026-11-30']]) {
    await assert.rejects(() => cekData(db, a), (e) => e.status === 400, JSON.stringify(a));
  }
});

// ---- hak akses lewat /api/rpc ----------------------------------------------------------------------------------------
const env = { PBKDF2_ITER: '10000' };
const run = async (fn, ...a) => { try { return await fn(...a); } catch (e) { return errorResponse(e); } };
const doLogin = (db, nik) => run(login.handle, { request: req('/api/auth/login', { body: { nik, password: 'Benar1234' } }), env }, db);
const call = (db, cookie, a = []) => run(rpc.handle, { request: req('/api/rpc/admincekdata', { body: { a }, cookie }), env, params: { fn: 'admincekdata' } }, db);

test('admincekdata: Admin Utama dan Administrator boleh; Admin Koorbam, Koorbam, BAM, BAS ditolak', async () => {
  const users = [
    await makeUser('UTM', 'Benar1234', { jabatan: 'ADMIN_PUSAT', bam_scope: null }),
    await makeUser('ADM', 'Benar1234', { jabatan: 'ADMINISTRATOR', bam_scope: null }),
    await makeUser('AKB', 'Benar1234', { jabatan: 'ADMIN_KOORBAM' }),
    await makeUser('KOR', 'Benar1234', { jabatan: 'KOORBAM' }),
    await makeUser('BAM1', 'Benar1234', { jabatan: 'BAM' }),
    await makeUser('BAS1', 'Benar1234', { jabatan: 'BAS' }),
  ];
  const db = fakeDb(users, {
    rows: (s) => {
      if (/^SELECT MIN\(tanggal\) AS mn, MAX\(tanggal\) AS mx FROM sales_toko/.test(s)) return [{ mn: '2026-11-01', mx: '2026-11-02' }];
      if (/^SELECT tanggal, COUNT\(\*\) AS toko/.test(s)) return [{ tanggal: '2026-11-01', toko: 2, prod: '10.5', sq: '3', sr: '300', bq: '1', br: '50' }];
      return null;
    },
  });
  for (const nik of ['UTM', 'ADM']) {
    const res = await call(db, cookieOf(await doLogin(db, nik)), ['2026-11-01', '2026-11-02']);
    assert.equal(res.status, 200, nik);
    const j = await res.json();
    assert.deepEqual(j.rows, [['2026-11-01', 2, 10.5, 3, 300, 1, 50]]);
    assert.deepEqual(j.total, [10.5, 3, 300, 1, 50]);
  }
  for (const nik of ['AKB', 'KOR', 'BAM1', 'BAS1']) {
    const res = await call(db, cookieOf(await doLogin(db, nik)), ['2026-11-01', '2026-11-02']);
    assert.equal(res.status, 403, nik);
  }
  assert.equal((await call(db, null, [])).status, 401);          // belum login
  assert.equal(handlers.admincekdata.need, 'pusat');
});

test('admincekdata: tidak ikut cache (selalu data terbaru)', () => {
  assert.notEqual(handlers.admincekdata.need, 'view');          // cache RPC hanya untuk fungsi get* dengan need 'view'
  assert.ok(!/^get/.test('admincekdata'));
});
