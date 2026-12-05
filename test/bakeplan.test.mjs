// Hitungan Bake Plan (Perform Toko) diambil langsung dari index.html (blok BAKEPLAN-START .. END), tanpa DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const m = /\/\*BAKEPLAN-START\*\/([\s\S]*?)\/\*BAKEPLAN-END\*\//.exec(html);
assert.ok(m, 'blok BAKEPLAN tidak ditemukan di index.html');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(m[1] + '\nthis.api={BKDEF,bkCalc,bkSplit,bkTimes,bkClock,bkMin};', ctx);
const plain = v => JSON.parse(JSON.stringify(v));   // objek dari vm punya prototipe berbeda; samakan dulu
const { BKDEF, bkCalc, bkSplit, bkTimes, bkClock, bkMin } = ctx.api;

// 10 item, 30 hari: item i terjual (100 - 10*i) pcs; item ke-10 tidak laku
const mk = n => Array.from({ length: n }, (_, i) => ({ name: 'ITEM ' + String(i + 1).padStart(2, '0'), q: Math.max(0, 300 - 30 * i), rp: 1000, barp: 50, st: 5 }));
const opt = (o = {}) => Object.assign({}, BKDEF, { tq: 0 }, o);

test('pareto = 30% dari jumlah item, diurutkan QPD tertinggi', () => {
  const R = bkCalc(mk(10), 30, opt());
  assert.equal(R.nPar, 3);
  assert.deepEqual(plain(R.list.filter(x => x.pareto).map(x => x.name)), ['ITEM 01', 'ITEM 02', 'ITEM 03']);
  assert.equal(R.list[0].rank, 1);
  assert.ok(R.list[0].qpd > R.list[1].qpd);
});

test('pareto membulat ke 30% terdekat, minimal 1, dan item tanpa penjualan tidak pernah pareto', () => {
  assert.equal(bkCalc(mk(11), 30, opt()).nPar, 3);   // 3,3 -> 3
  assert.equal(bkCalc(mk(12), 30, opt()).nPar, 4);   // 3,6 -> 4
  assert.equal(bkCalc(mk(2), 30, opt()).nPar, 1);    // minimal 1
  const R = bkCalc([{ name: 'A', q: 0, rp: 0, barp: 0, st: 3 }, { name: 'B', q: 0, rp: 0, barp: 0, st: 0 }], 30, opt({ par: 100 }));
  assert.equal(R.list.filter(x => x.pareto).length, 0);
  assert.equal(R.tot.tgt, 0);
});

test('parameter pareto bisa diubah', () => {
  assert.equal(bkCalc(mk(10), 30, opt({ par: 50 })).nPar, 5);
});

test('target produksi = kontribusi x QPD toko x (1+buffer); jumlah batch selalu tepat sama dengan target', () => {
  const items = [{ name: 'A', q: 600, rp: 0, barp: 0, st: 0 }, { name: 'B', q: 300, rp: 0, barp: 0, st: 0 }, { name: 'C', q: 100, rp: 0, barp: 0, st: 0 }];
  const R = bkCalc(items, 30, opt({ buf: 10 }));   // QPD toko = 1000/30 = 33,33
  const by = Object.fromEntries(R.list.map(x => [x.name, x]));
  assert.equal(by.A.tgt, Math.round(0.6 * (1000 / 30) * 1.1));   // 22
  assert.equal(by.B.tgt, Math.round(0.3 * (1000 / 30) * 1.1));   // 11
  R.list.forEach(x => assert.equal(x.b.reduce((a, b) => a + b, 0), x.tgt));
  assert.equal(R.tot.b.reduce((a, b) => a + b, 0), R.tot.tgt);
});

test('target QPD manual menggantikan QPD aktual', () => {
  const items = [{ name: 'A', q: 300, rp: 0, barp: 0, st: 0 }, { name: 'B', q: 300, rp: 0, barp: 0, st: 0 }];
  const R = bkCalc(items, 30, opt({ tq: 40, buf: 0 }));
  assert.deepEqual(plain(R.list.map(x => x.tgt)), [20, 20]);
});

test('item laku selalu dapat minimal 1 pcs', () => {
  const items = [{ name: 'BESAR', q: 10000, rp: 0, barp: 0, st: 0 }, { name: 'KECIL', q: 1, rp: 0, barp: 0, st: 0 }];
  const R = bkCalc(items, 30, opt());
  assert.equal(R.list.find(x => x.name === 'KECIL').tgt, 1);
});

test('Non Pareto hanya Batch 1; Pareto dibagi 60/40', () => {
  const R = bkCalc(mk(10), 30, opt({ one: true, p1: 60, nb: 2 }));
  R.list.filter(x => !x.pareto).forEach(x => assert.equal(x.b[1], 0));
  const p = R.list[0];
  assert.ok(p.b[0] > p.b[1] && p.b[1] > 0);
  const R2 = bkCalc(mk(10), 30, opt({ one: false, nb: 2 }));
  assert.ok(R2.list.filter(x => !x.pareto && x.tgt >= 4).every(x => x.b[1] > 0));
});

test('bkSplit: jumlah tepat, sisa pembulatan ke batch dengan pecahan terbesar', () => {
  assert.deepEqual(plain(bkSplit(1, [0.6, 0.4])), [1, 0]);
  assert.deepEqual(plain(bkSplit(5, [0.5, 0.25, 0.25])), [3, 1, 1]);
  assert.deepEqual(plain(bkSplit(0, [0.6, 0.4])), [0, 0]);
  assert.deepEqual(plain(bkSplit(7, [1, 0, 0])), [7, 0, 0]);
  for (let t = 0; t < 40; t++) assert.equal(bkSplit(t, [0.5, 0.3, 0.2]).reduce((a, b) => a + b, 0), t);
});

test('satu batch: semua ke Batch 1', () => {
  const R = bkCalc(mk(10), 30, opt({ nb: 1 }));
  R.list.forEach(x => { assert.equal(x.b.length, 1); assert.equal(x.b[0], x.tgt); });
});

test('jadwal batch: thaw, bake, ready dan penanda lewat 19.00', () => {
  const T = bkTimes(opt({ nb: 3, t1: '07:30', gap: 4, prep: 120, bk: 15 }));
  assert.deepEqual(plain(T.map(x => [x.thaw, x.bake, x.ready])), [['05:30', '07:30', '07:45'], ['09:30', '11:30', '11:45'], ['13:30', '15:30', '15:45']]);
  assert.ok(T.every(x => !x.late));
  const L = bkTimes(opt({ nb: 3, t1: '12:00', gap: 4 }));
  assert.deepEqual(plain(L.map(x => x.late)), [false, false, true]);   // 20:00 > 19:00
  assert.equal(bkClock(-30), '23:30');
  assert.equal(bkMin('7:05'), 425);
  assert.equal(bkMin('xx'), null);
});

test('DSI, BA% dan kontribusi pareto', () => {
  const R = bkCalc([{ name: 'A', q: 300, rp: 1000, barp: 100, st: 20 }, { name: 'B', q: 100, rp: 0, barp: 0, st: 0 }], 30, opt({ par: 50 }));
  const a = R.list[0];
  assert.equal(a.qpd, 10);
  assert.equal(a.dsi, 2);
  assert.equal(a.ba, 0.1);
  assert.equal(R.list[1].ba, 0);
  assert.equal(R.parKt, 0.75);
});

test('data kosong / hari 0 tidak error', () => {
  const R = bkCalc([], 0, opt());
  assert.equal(R.N, 0);
  assert.equal(R.tot.tgt, 0);
  const R2 = bkCalc(mk(3), 0, opt());
  assert.equal(R2.tot.tgt, 0);
});

test('baris TOTAL: DSI dan BA% keseluruhan', () => {
  const R = bkCalc([{ name: 'A', q: 300, rp: 1000, barp: 100, st: 20 }, { name: 'B', q: 100, rp: 1000, barp: 0, st: 10 }], 30, opt());
  assert.equal(R.tot.st, 30);
  assert.ok(Math.abs(R.tot.dsi - 30 / (400 / 30)) < 1e-9);
  assert.equal(R.tot.ba, 0.05);
  assert.equal(bkCalc([], 30, opt()).tot.dsi, null);
});
