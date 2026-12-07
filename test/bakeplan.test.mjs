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
vm.runInContext(m[1] + '\nthis.api={BKDEF,bkCalc,bkSplit,bkSchedule,bkGrid,bkLay,bkItemTimes,bkNoProof,bkState,bkSlots,bkClock,bkMin};', ctx);
const plain = v => JSON.parse(JSON.stringify(v));   // objek dari vm punya prototipe berbeda; samakan dulu
const { BKDEF, bkCalc, bkSplit, bkSchedule, bkGrid, bkLay, bkItemTimes, bkNoProof, bkState, bkSlots, bkClock, bkMin } = ctx.api;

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

test('minimal produksi: Pareto 4 pcs, Non Pareto 2 pcs', () => {
  const items = [{ name: 'BESAR', q: 10000, rp: 0, barp: 0, st: 0 }, { name: 'KECIL', q: 1, rp: 0, barp: 0, st: 0 }];
  const R = bkCalc(items, 30, opt({ buf: 0, tq: 5 }));   // target QPD sangat kecil, hanya minimal yang menahan
  const by = Object.fromEntries(R.list.map(x => [x.name, x]));
  assert.equal(by.BESAR.pareto, true);
  assert.equal(by.BESAR.tgt, 5);                          // 5 > minimal 4
  assert.equal(by.KECIL.tgt, 2);                          // Non Pareto: minimal 2
  const R2 = bkCalc(items, 30, opt({ buf: 0, tq: 1 }));
  assert.equal(R2.list.find(x => x.name === 'BESAR').tgt, 4);
  assert.equal(bkCalc(items, 30, opt({ minP: 6, minN: 3, tq: 1 })).list.find(x => x.name === 'KECIL').tgt, 3);
});

test('item yang masih ada stock selalu punya target produksi, walau belum laku', () => {
  const items = [{ name: 'LAKU', q: 300, rp: 0, barp: 0, st: 0 }, { name: 'STOCK SAJA', q: 0, rp: 0, barp: 0, st: 12 }, { name: 'KOSONG', q: 0, rp: 0, barp: 0, st: 0 }];
  const R = bkCalc(items, 30, opt());
  const by = Object.fromEntries(R.list.map(x => [x.name, x]));
  assert.equal(by['STOCK SAJA'].tgt, 2);
  assert.equal(by['STOCK SAJA'].pareto, false);
  assert.deepEqual(plain(by['STOCK SAJA'].b), [2, 0]);   // Non Pareto cukup Batch 1
  assert.equal(by.KOSONG.tgt, 0);                          // tidak laku dan tidak ada stock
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

test('waktu item: thaw -> proof -> bake -> ready; PIE tanpa proof', () => {
  const o = opt({ th: 60, pf: 60, bk: 15, nopf: 'PIE' });
  assert.deepEqual(plain(bkItemTimes('POLO COKLAT', bkMin('06:30'), o)), { thaw: 390, proof: 450, bake: 510, ready: 525 });   // 6:30, 7:30, 8:30, 8:45
  assert.deepEqual(plain(bkItemTimes('CHOCO TOPPING PIE', bkMin('06:30'), o)), { thaw: 390, proof: null, bake: 450, ready: 465 });   // 6:30, -, 7:30, 7:45
  assert.equal(bkNoProof('Cream Cheese Topping Pie', o), true);
  assert.equal(bkNoProof('POLO KEJU', o), false);
  assert.equal(bkNoProof('POLO KEJU', opt({ pf: 0 })), true);
  assert.equal(bkNoProof('DANISH X', opt({ nopf: 'pie, danish' })), true);
  assert.equal(bkNoProof('DANISH X', opt({ nopf: '' })), false);
});

test('jadwal batch: hanya item ber-qty, mulai thaw tiap batch, penanda lewat 19.00', () => {
  const items = [{ name: 'POLO COKLAT', q: 600, rp: 0, barp: 0, st: 0 }, { name: 'CHOCO PIE', q: 300, rp: 0, barp: 0, st: 0 }, { name: 'KECIL', q: 6, rp: 0, barp: 0, st: 0 }];
  const o = opt({ nb: 2, t1: '06:30', gapm: 180 });
  const R = bkCalc(items, 30, o), SC = bkSchedule(R.list, o);
  assert.equal(SC.length, 2);
  assert.deepEqual(plain(SC.map(x => x.start)), [390, 570]);   // 6:30 dan 9:30
  assert.ok(SC[0].items.some(x => x.name === 'KECIL'));        // Non Pareto di Batch 1
  assert.ok(!SC[1].items.some(x => x.name === 'KECIL'));       // dan tidak di Batch 2
  assert.equal(SC[0].qty, R.tot.b[0]);
  const pie = SC[0].items.find(x => x.name === 'CHOCO PIE'), polo = SC[0].items.find(x => x.name === 'POLO COKLAT');
  assert.equal(pie.t.proof, null);
  assert.ok(polo.t.ready > pie.t.ready);
  assert.equal(SC[0].r1, pie.t.ready);
  assert.equal(SC[0].r2, polo.t.ready);
  assert.equal(SC[0].late, false);
  const L = bkSchedule(bkCalc(items, 30, opt({ nb: 3, t1: '14:00', gapm: 180 })).list, opt({ nb: 3, t1: '14:00', gapm: 180 }));
  assert.deepEqual(plain(L.map(x => x.late)), [false, false, true]);   // thaw 20:00 -> bake > 19:00
  assert.equal(bkClock(-30), '23:30');
  assert.equal(bkMin('7:05'), 425);
  assert.equal(bkMin('xx'), null);
});

test('kolom waktu 15 menit dan status titik seperti ALOKASI BAKE', () => {
  const o = opt();
  const x = { t: bkItemTimes('POLO COKLAT', 390, o) };                         // thaw 6:30, proof 7:30, bake 8:30, ready 8:45
  const st = t => bkState(t, x);
  assert.equal(st(375), '');                                                    // 6:15 belum mulai
  assert.equal([st(390), st(435), st(450), st(495), st(510), st(525), st(540)].join(','), 't,t,p,p,b,r,r');
  const pie = { t: bkItemTimes('PIE', 390, o) };                               // bake 7:30, ready 7:45
  assert.equal([bkState(435, pie), bkState(450, pie), bkState(465, pie)].join(','), 't,b,r');   // tepat satu titik bake (15 menit)
  const B = { start: 390, r2: 525, items: [x] };
  const sl = bkSlots(B, 15);
  assert.equal(sl[0], 390);
  assert.equal(sl[1] - sl[0], 15);
  assert.ok(sl[sl.length - 1] >= 525 + 15);                                    // ada kolom display setelah ready
  assert.equal(bkSlots({ start: 0, r2: null, items: [] }, 15).length, 0);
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
  const R2 = bkCalc(mk(3), 0, opt());   // hari 0: QPD 0, item ber-stock tetap dapat minimal Non Pareto, tanpa NaN
  assert.equal(R2.tot.qpd, 0);
  assert.ok(R2.list.every(x => Number.isFinite(x.tgt) && x.b.every(Number.isFinite)));
  assert.equal(R2.tot.tgt, 6);
});

test('baris TOTAL: DSI dan BA% keseluruhan', () => {
  const R = bkCalc([{ name: 'A', q: 300, rp: 1000, barp: 100, st: 20 }, { name: 'B', q: 100, rp: 1000, barp: 0, st: 10 }], 30, opt());
  assert.equal(R.tot.st, 30);
  assert.ok(Math.abs(R.tot.dsi - 30 / (400 / 30)) < 1e-9);
  assert.equal(R.tot.ba, 0.05);
  assert.equal(bkCalc([], 30, opt()).tot.dsi, null);
});

test('tabel gabungan: tiap item satu baris, tiap batch punya sel (null bila tidak diproduksi) dan titik per kolom waktu', () => {
  const items = [{ name: 'POLO COKLAT', q: 600, rp: 0, barp: 0, st: 0 }, { name: 'CHOCO PIE', q: 300, rp: 0, barp: 0, st: 0 }, { name: 'KECIL', q: 6, rp: 0, barp: 0, st: 0 }];
  const o = opt({ nb: 2 }), R = bkCalc(items, 30, o), SC = bkSchedule(R.list, o), G = bkGrid(R, SC);
  assert.equal(G.rows.length, R.list.length);
  assert.equal(G.bat.length, 2);
  G.rows.forEach(r => assert.equal(r.cells.length, 2));
  const kecil = G.rows.find(r => r.x.name === 'KECIL');
  assert.ok(kecil.cells[0] && kecil.cells[1] === null);            // Non Pareto hanya Batch 1
  G.rows.forEach(r => r.cells.forEach((c, bi) => { if (c) assert.equal(c.dots.length, G.bat[bi].sl.length); }));
  // jumlah qty tiap batch di grid = total batch
  G.bat.forEach((b, bi) => assert.equal(G.rows.reduce((a, r) => a + (r.cells[bi] ? r.cells[bi].qty : 0), 0), b.B.qty));
  // item tanpa proof: titik proof tidak pernah muncul
  const pie = G.rows.find(r => r.x.name === 'CHOCO PIE').cells[0];
  assert.ok(!pie.dots.includes('p') && pie.dots.includes('b') && pie.dots.includes('r'));
  const polo = G.rows.find(r => r.x.name === 'POLO COKLAT').cells[0];
  assert.ok(polo.dots.includes('t') && polo.dots.includes('p') && polo.dots.includes('b') && polo.dots.includes('r'));
  assert.equal(polo.dots.filter(d => d === 'b').length, 1);        // bake 15 menit = satu titik
});

test('bkLay: tata letak kepala dengan colspan dan rowspan (dasar JPG / Excel / CSV)', () => {
  // dua baris kepala seperti tabel utama: NO (rs2), PENJUALAN (cs2) di atas QPD, BA
  const L = bkLay([[{ t: 'NO', rs: 2 }, { t: 'PENJUALAN', cs: 2 }, { t: 'STOCK', rs: 2 }], [{ t: 'QPD' }, { t: 'BA' }]]);
  assert.equal(L.nc, 4);
  assert.equal(L.nr, 2);
  const at = t => plain(L.cells.find(x => x.t === t));
  assert.deepEqual([at('NO').r, at('NO').c, at('NO').rs], [0, 0, 2]);
  assert.deepEqual([at('PENJUALAN').r, at('PENJUALAN').c, at('PENJUALAN').cs], [0, 1, 2]);
  assert.deepEqual([at('STOCK').r, at('STOCK').c], [0, 3]);
  assert.deepEqual([at('QPD').r, at('QPD').c], [1, 1]);      // melewati kolom NO yang menjangkau 2 baris
  assert.deepEqual([at('BA').r, at('BA').c], [1, 2]);
  // tiga baris (kepala jadwal): dua sel rs3 di kiri, kelompok batch, lalu label jam di baris ketiga
  const J = bkLay([[{ t: 'NO', rs: 3 }, { t: 'DESK', rs: 3 }, { t: 'B1', cs: 7 }], [{ t: 'QTY', rs: 2 }, { t: 'THAW', rs: 2 }, { t: 'JADWAL', cs: 5 }], [{ t: '6:30' }, { t: '6:45' }, { t: '7:00' }, { t: '7:15' }, { t: '7:30' }]]);
  assert.equal(J.nc, 9);
  const jt = t => plain(J.cells.find(x => x.t === t));
  assert.deepEqual([jt('QTY').r, jt('QTY').c], [1, 2]);
  assert.deepEqual([jt('JADWAL').r, jt('JADWAL').c], [1, 4]);
  assert.deepEqual([jt('6:30').r, jt('6:30').c], [2, 4]);     // tepat di bawah JADWAL
  assert.deepEqual([jt('7:30').r, jt('7:30').c], [2, 8]);
});

test('item MODIS Tidak Aktif dengan stock 0 tidak ditampilkan (seperti halaman Stock)', () => {
  const items = [
    { name: 'AKTIF LAKU', q: 300, rp: 0, barp: 0, st: 10, md: 'RSBD', na: false },
    { name: 'TIDAK AKTIF STOCK 0', q: 0, rp: 0, barp: 0, st: 0, md: 'Tidak Aktif', na: true },        // disembunyikan
    { name: 'TIDAK AKTIF ADA STOCK', q: 0, rp: 0, barp: 0, st: 7, md: 'Tidak Aktif', na: true },      // tetap tampil (ada stock)
    { name: 'AKTIF STOCK 0', q: 0, rp: 0, barp: 0, st: 0, md: 'RSBD', na: false },                    // aktif: tetap tampil
    { name: 'TANPA INFO MODIS', q: 60, rp: 0, barp: 0, st: 0, md: '-', na: false },                    // hanya ada penjualan: tampil
  ];
  const R = bkCalc(items, 30, opt());
  const names = plain(R.list.map(x => x.name));
  assert.ok(!names.includes('TIDAK AKTIF STOCK 0'));
  assert.ok(names.includes('TIDAK AKTIF ADA STOCK') && names.includes('AKTIF STOCK 0') && names.includes('TANPA INFO MODIS') && names.includes('AKTIF LAKU'));
  assert.equal(R.N, 4);                                                                                // jumlah item tidak menghitung yang disembunyikan
  assert.equal(R.list.find(x => x.name === 'TIDAK AKTIF ADA STOCK').md, 'Tidak Aktif');
  assert.equal(R.list.find(x => x.name === 'AKTIF LAKU').md, 'RSBD');
  // jumlah Pareto mengikuti item yang tampil: 30% dari 4 = 1
  assert.equal(R.nPar, 1);
  // item tanpa properti MODIS (data lama) tetap dihitung seperti biasa
  const R2 = bkCalc([{ name: 'A', q: 30, rp: 0, barp: 0, st: 0 }], 30, opt());
  assert.equal(R2.N, 1);
  assert.equal(R2.list[0].md, '-');
});
