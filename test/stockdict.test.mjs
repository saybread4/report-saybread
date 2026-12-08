import test from 'node:test';
import assert from 'node:assert/strict';
import { handlers } from '../functions/_lib/handlers/index.js';

const PUSAT = { jabatan: 'ADMIN_PUSAT', bam_scope: null };

// Kamus mv_stock_dict TIDAK punya toko i_tk=222 (hash beda) -> dulu tampil "undefined"/kosong.
function db() {
  return {
    async query(sql) {
      const s = sql.replace(/\s+/g, ' ');
      if (/FROM mv_stock_dict/.test(s)) return [
        { dim: 'cab', k: 1, v: 'SIDOARJO (G301)' }, { dim: 'bas', k: 1, v: 'BAS A' }, { dim: 'as', k: 1, v: 'AS A' },
        { dim: 'tk', k: 111, v: JSON.stringify(['G001', 'Toko Satu', 'AM1', 'BT1']) },
        { dim: 'ds', k: 1, v: 'POLO KEJU' }, { dim: 'jn', k: 1, v: 'DOUGH' }, { dim: 'md', k: 1, v: 'RSBC' },
      ];
      let m = /SELECT i_cab, i_bas, i_as, i_tk FROM mv_stock_idx/.exec(s);
      if (m) return [{ i_cab: 1, i_bas: 1, i_as: 1, i_tk: 111 }, { i_cab: 1, i_bas: 1, i_as: 1, i_tk: 222 }];
      if (/SELECT i_ds, i_jn, i_md FROM mv_stock_idx/.test(s)) return [{ i_ds: 1, i_jn: 1, i_md: 1 }];
      if (/SELECT i_tk, MIN\(kode\) AS kode FROM mv_stock_idx/.test(s)) return [{ i_tk: 222, kode: 'g002 ' }];
      if (/FROM toko/.test(s)) return [{ kode: 'G002', toko: 'Toko Dua', bam: '', bas: 'BAS A', bastr: 'BT2', am: 'AM2', as_: 'AS A' }];
      if (/MAX\(tanggal\)/.test(s)) return [{ t: '2026-12-07' }];
      return [];
    },
    async exec() {},
  };
}

test('Stock: toko yang tidak ada di kamus mv_stock_dict dipulihkan dari kode + tabel toko (bukan kosong/undefined)', async () => {
  const m = await handlers.getmeta.run({ db: db(), user: PUSAT }, []);
  const t = m.d.tk;
  assert.equal(t.length, 2);
  assert.deepEqual(t[0], ['G001', 'Toko Satu', 'AM1', 'BT1']);
  assert.equal(t[1][0], 'g002');
  assert.equal(t[1][1], 'Toko Dua');
});
