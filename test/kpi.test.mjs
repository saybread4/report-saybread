import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handlers } from '../functions/_lib/handlers/index.js';
import { score } from '../functions/_lib/handlers/kpi.js';

test('KPI: batas nilai', () => {
  assert.deepEqual([-1, 0, 1, 3, 5, 5.1].map((v) => score('spd', v)), [0, 5, 10, 20, 20, 30]);
  assert.deepEqual([5.99, 6, 10, 10.01].map((v) => score('ret', v)), [20, 10, 10, 0]);
  assert.equal(score('ach', null), 0);
});

test('KPI WYO: peringkat, periode, akses', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE toko (kode TEXT, bam TEXT, koorbam TEXT, branches_detail TEXT);
    CREATE TABLE mv_tgl (kode TEXT, tanggal TEXT, prod REAL, qty REAL, rp REAL, barp REAL);
    CREATE TABLE mv_dates (tanggal TEXT);
    CREATE TABLE budged (branches_detail TEXT, bam TEXT, bulan INT, tahun INT, budged REAL);
    CREATE TABLE budged_override ("key" TEXT, val REAL);
    INSERT INTO toko VALUES ('A','AAA','WYO','C1'),('B','BBB','WYO','C2'),('Z','ZZZ','LAIN','C3');
    INSERT INTO mv_dates VALUES ('2026-11-01'),('2026-12-01');
    INSERT INTO mv_tgl VALUES ('A','2026-11-01',10,9,1000,80),('A','2026-12-01',13,12,1100,50),
      ('B','2026-11-01',10,9,1000,50),('B','2026-12-01',9,8,900,120),('Z','2026-12-01',1,1,5,0);
    INSERT INTO budged VALUES ('C1','AAA',12,2026,31000),('C2','BBB',12,2026,62000);`);
  const db = { async query(s, a = []) { return raw.prepare(s).all(...a); } };
  const run = (user, a) => handlers.getkpiwyo.run({ db, user }, a);
  const admin = { jabatan: 'ADMIN_PUSAT' };
  const r = await run(admin, ['2026-12']);
  assert.deepEqual(r.data[0].rows.map((x) => [x.bam, x.total]), [['AAA', 110], ['BBB', 0]]);
  const p = await run(admin, ['P0']);
  assert.equal(p.rank[0].bam, 'AAA');
  assert.equal((await run({ jabatan: 'BAM', bam_scope: ['BBB'] }, [])).data[0].rows.length, 2);
  await assert.rejects(run({ jabatan: 'BAM', bam_scope: ['ZZZ'] }, []));
  await assert.rejects(run({ jabatan: 'BAS', bam_scope: ['AAA'] }, []));
});

test('KPI WYO: target BAM tetap ada walau sebagian Branches Detail-nya tidak punya budged', async () => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE toko (kode TEXT, bam TEXT, koorbam TEXT, branches_detail TEXT);
    CREATE TABLE mv_tgl (kode TEXT, tanggal TEXT, prod REAL, qty REAL, rp REAL, barp REAL);
    CREATE TABLE mv_dates (tanggal TEXT);
    CREATE TABLE budged (branches_detail TEXT, bam TEXT, bulan INT, tahun INT, budged REAL);
    CREATE TABLE budged_override (\"key\" TEXT, val REAL);
    INSERT INTO toko VALUES ('A','NEH','WYO','C1'),('B','NEH','WYO','C2');
    INSERT INTO mv_dates VALUES ('2026-11-30'),('2026-12-31');
    INSERT INTO mv_tgl VALUES ('A','2026-11-30',1,1,1000,0),('B','2026-11-30',1,1,1000,0),('A','2026-12-31',1,1,1000,0),('B','2026-12-31',1,1,1000,0);
    INSERT INTO budged VALUES ('C1','NEH',12,2026,62000);`);   // C2 tidak punya budged
  const db = { async query(s, a = []) { return raw.prepare(s).all(...a); } };
  const r = await handlers.getkpiwyo.run({ db, user: { jabatan: 'ADMIN_PUSAT' } }, ['2026-12', 'closing']);
  const x = r.data[0].rows.find((v) => v.bam === 'NEH');
  assert.equal(x.tgt, 62000);
  assert.ok(x.v.ach > 0);
});
