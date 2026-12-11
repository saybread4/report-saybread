import test from 'node:test';
import assert from 'node:assert/strict';
import { handlers } from '../functions/_lib/handlers/index.js';

// Tiru driver TiDB: tiap SELECT dipotong di 10.000 baris tanpa galat.
test('getrows (BAM): toko setelah baris ke-10.000 di mv_stock_last tetap ikut', async () => {
  const last = Array.from({ length: 12000 }, (_, i) => ({ kode: 'T' + String(i).padStart(5, '0'), tgl: '2026-12-09' }));
  let dipakai = null;
  const db = {
    async exec() {},
    async query(sql, a = []) {
      const cut = (rows) => {
        const m = sql.match(/LIMIT (\d+) OFFSET (\d+)/);
        return (m ? rows.slice(+m[2], +m[2] + +m[1]) : rows).slice(0, 10000);
      };
      if (/FROM mv_stock_last/.test(sql)) return cut(last);
      if (/FROM toko/.test(sql)) return cut([{ kode: 'T00001' }, { kode: 'T11999' }]);
      if (/FROM mv_stock_idx/.test(sql) && /kode IN/.test(sql)) dipakai = a.filter((x) => typeof x === 'string');
      return [];
    },
  };
  await handlers.getrows.run({ db, user: { jabatan: 'BAM', bam_scope: ['NEH'] } }, []);
  assert.deepEqual(dipakai, ['T00001', 'T11999']);
});
