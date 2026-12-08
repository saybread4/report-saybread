// KPI BAM area KOORBAM WYO. Kriteria: KPI_REG_1_WYO.xlsx. Hanya membaca (mv_tgl, mv_ks, toko, budged).
import { isPusat } from '../auth.js';
import { HttpError } from '../http.js';
import { norm, nz, num } from '../util.js';
import { queryAll, ymd, rnd } from '../ks.js';

export const KOORBAM = 'WYO';
export const PERIODS = [['2026-12', '2027-01'], ['2027-02', '2027-03'], ['2027-04', '2027-05'], ['2027-06', '2027-07'], ['2027-08', '2027-09'], ['2027-10', '2027-11', '2027-12']];

const r2 = (v) => rnd(v, 2);
// v: omset = selisih Rp; spd = growth %; prod = selisih pcs; ret = BA %; imp = poin BA % turun; ach = % target. null = tidak ada data -> 0.
export const SCORE = {
  om: (v) => (v > 0 ? 10 : 0),
  spd: (v) => (v > 5 ? 30 : v >= 3 ? 20 : v >= 1 ? 10 : v >= 0 ? 5 : 0),
  prod: (v) => (v > 2 ? 10 : v >= 1 ? 7 : v >= 0 ? 5 : 0),
  ret: (v) => (v < 6 ? 20 : v <= 10 ? 10 : 0),
  imp: (v) => (v > 2 ? 20 : v >= 1 ? 10 : 0),
  ach: (v) => (v > 100 ? 20 : v >= 80 ? 10 : 0),
};
export const score = (k, v) => (v == null || !Number.isFinite(v) ? 0 : SCORE[k](r2(v)));

const dim = (k) => new Date(Date.UTC(+k.slice(0, 4), +k.slice(5), 0)).getUTCDate();
const prevKey = (k) => new Date(Date.UTC(+k.slice(0, 4), +k.slice(5) - 2, 1)).toISOString().slice(0, 7);
const day = (k, d) => `${k}-${String(d).padStart(2, '0')}`;

async function stores(db) {
  const t = await queryAll(db, 'SELECT kode, bam, koorbam, branches_detail AS cab FROM toko', [], 'kode');
  return t.map((r) => ({ k: norm(r.kode), bam: nz(r.bam).toUpperCase(), kb: nz(r.koorbam).toUpperCase(), cab: nz(r.cab) }));
}
// Boleh melihat: Admin Utama / Administrator, atau KOORBAM / Admin KOORBAM / BAM yang areanya memuat BAM WYO.
function allowed(user, list) {
  if (isPusat(user)) return true;
  if (!['KOORBAM', 'ADMIN_KOORBAM', 'BAM'].includes(user.jabatan)) return false;
  const mine = new Set(user.bam_scope || []);
  return list.some((s) => s.kb === KOORBAM && mine.has(s.bam));
}

async function agg(db, from, to) {
  const p = (await db.query('SELECT MAX(tanggal) AS m FROM mv_tgl WHERE tanggal >= ? AND tanggal <= ? AND prod > 0', [from, to]))[0];
  const pl = p && p.m ? ymd(p.m) : from;   // hari terakhir yang produksinya belum diinput tidak dihitung di PPD
  const rows = await queryAll(db, `SELECT kode, SUM(rp) AS rp, SUM(barp) AS ba, SUM(CASE WHEN qty > 0 THEN 1 ELSE 0 END) AS n,
      SUM(CASE WHEN tanggal <= ? THEN prod ELSE 0 END) AS pd, SUM(CASE WHEN qty > 0 AND tanggal <= ? THEN 1 ELSE 0 END) AS np
      FROM mv_tgl WHERE tanggal >= ? AND tanggal <= ? GROUP BY kode`, [pl, pl, from, to], 'kode');
  const m = new Map();
  for (const r of rows) {
    const k = norm(r.kode), x = m.get(k) || { rp: 0, ba: 0, n: 0, pd: 0, np: 0 };
    for (const f in x) x[f] += num(r[f]);
    m.set(k, x);
  }
  return m;
}

function sumBy(list, m) {
  const out = new Map();
  for (const s of list) {
    const v = m.get(s.k); if (!v || s.kb !== KOORBAM || !s.bam) continue;
    const x = out.get(s.bam) || { rp: 0, ba: 0, n: 0, pd: 0, np: 0, tk: 0, cab: new Set() };
    for (const f of ['rp', 'ba', 'n', 'pd', 'np']) x[f] += v[f];
    if (v.n) { x.tk += 1; if (s.cab) x.cab.add(s.cab); }
    out.set(s.bam, x);
  }
  return out;
}

// Target BAM: budged cabang per kolom budged.bam; bila kolom itu tidak cocok, dibagi menurut porsi sales bulan lalu.
// Override budged cabang (halaman Budged) menggantikan totalnya.
function targets(list, key, budRows, ovr, prevM, curM) {
  const cabs = new Map();
  for (const s of list) {
    if (!s.cab) continue;
    const c = cabs.get(norm(s.cab)) || { name: s.cab, all: 0, bam: new Map(), wyo: new Set() };
    const v = (prevM.get(s.k) || curM.get(s.k) || { rp: 0 }).rp;
    c.all += v; c.bam.set(s.bam, (c.bam.get(s.bam) || 0) + v);
    if (s.kb === KOORBAM && curM.has(s.k)) c.wyo.add(s.bam);
    cabs.set(norm(s.cab), c);
  }
  const out = new Map(), miss = new Set(), why = new Map();   // why: BAM -> nama Branches Detail yang budged-nya tidak ditemukan
  for (const [n, c] of cabs) {
    if (!c.wyo.size) continue;
    const rows = budRows.filter((b) => norm(b.cab) === n && num(b.tahun) === +key.slice(0, 4) && num(b.bulan) === +key.slice(5));
    let total = rows.reduce((a, b) => a + num(b.budged), 0);
    const o = ovr.get(`${n}|${key}`);
    if (o != null) total = o;
    const named = rows.length > 0 && rows.every((b) => c.bam.has(nz(b.bam).toUpperCase()));
    const rowSum = rows.reduce((a, b) => a + num(b.budged), 0);
    for (const bam of c.wyo) {
      if (!(total > 0)) { miss.add(bam); (why.get(bam) || why.set(bam, []).get(bam)).push(c.name); continue; }
      const share = named && rowSum > 0
        ? rows.filter((b) => nz(b.bam).toUpperCase() === bam).reduce((a, b) => a + num(b.budged), 0) / rowSum
        : c.all > 0 ? (c.bam.get(bam) || 0) / c.all : 1 / c.bam.size;
      out.set(bam, (out.get(bam) || 0) + total * share);
    }
  }
  return { out, miss, why };
}

const order = (a, b) => b.total - a.total || (b.v.spd ?? -1e9) - (a.v.spd ?? -1e9) || (b.v.ach ?? -1e9) - (a.v.ach ?? -1e9) || a.bam.localeCompare(b.bam);

async function month(db, list, key, mode, budRows, ovr) {
  const mx = (await db.query('SELECT MAX(tanggal) AS m FROM mv_tgl WHERE tanggal >= ? AND tanggal <= ? AND qty > 0', [day(key, 1), day(key, dim(key))]))[0];
  if (!mx || !mx.m) return null;
  const last = +ymd(mx.m).slice(8), N = dim(key), pk = prevKey(key);
  const cmp = mode === 'same' || mode === 'closing' ? mode : last < N ? 'same' : 'closing';
  const pLast = cmp === 'same' ? (last >= N ? dim(pk) : Math.min(last, dim(pk))) : dim(pk);
  const cm = await agg(db, day(key, 1), day(key, last));
  const pm = await agg(db, day(pk, 1), day(pk, pLast));
  const full = cmp === 'closing' ? pm : await agg(db, day(pk, 1), day(pk, dim(pk)));
  const C = sumBy(list, cm), P = sumBy(list, pm), T = targets(list, key, budRows, ovr, full, cm);
  const rows = [];
  for (const [bam, c] of C) {
    if (!c.n) continue;
    const p = P.get(bam), has = !!(p && p.n && p.rp > 0);
    const spd = c.rp / c.n, spdP = has ? p.rp / p.n : null;
    const ppd = c.np ? c.pd / c.np : null, ppdP = has && p.np ? p.pd / p.np : null;
    const ba = c.rp > 0 ? (c.ba / c.rp) * 100 : null, baP = has ? (p.ba / p.rp) * 100 : null;
    const tgt = T.out.get(bam) > 0 ? (T.out.get(bam) * last) / N : null;   // total target BAM = jumlah target cabang yang ada; cabang tanpa budged tidak menggugurkan target BAM
    const v = {
      om: has ? c.rp - p.rp : null,
      spd: has ? (spd / spdP - 1) * 100 : null,
      prod: ppd != null && ppdP != null ? ppd - ppdP : null,
      ret: ba,
      imp: ba != null && baP != null ? baP - ba : null,
      ach: tgt ? (c.rp / tgt) * 100 : null,
    };
    const s = {}; for (const k in v) s[k] = score(k, v[k]);
    rows.push({ bam, noBud: tgt ? [] : (T.why.get(bam) || []).sort(), cab: [...c.cab].sort(), tk: c.tk, rp: c.rp, rpP: has ? p.rp : null, spd, spdP, ppd, ppdP, ba, baP, tgt, v, s, total: Object.values(s).reduce((a, b) => a + b, 0) });
  }
  rows.sort(order).forEach((r, i) => { r.rank = i + 1; });
  return { key, last, days: N, cmp, prev: pk, pLast, rows };
}

export const kpiHandlers = {
  getkpiwyoakses: { need: 'view', async run({ db, user }) {
    try { return { ok: allowed(user, await stores(db)) }; } catch (e) { return { ok: false }; }
  } },
  getkpiwyo: {
    need: 'view',
    async run({ db, user }, a) {
      const list = await stores(db);
      if (!allowed(user, list)) throw new HttpError(403, 'Halaman KPI WYO hanya untuk area KOORBAM WYO.', 'FORBIDDEN');
      const months = [...new Set((await db.query('SELECT tanggal FROM mv_dates ORDER BY tanggal')).map((r) => ymd(r.tanggal).slice(0, 7)))];
      let sel = String(a[0] || ''); const mode = String(a[1] || 'auto');
      const pi = /^P[0-5]$/.test(sel) ? +sel.slice(1) : -1;
      if (pi < 0 && !months.includes(sel)) sel = months[months.length - 1] || '';
      const keys = pi >= 0 ? PERIODS[pi].filter((k) => months.includes(k)) : sel ? [sel] : [];
      const budRows = await db.query('SELECT branches_detail AS cab, bam, bulan, tahun, budged FROM budged');
      const ovr = new Map();
      for (const r of await db.query('SELECT `key` AS k, val FROM budged_override')) {
        const [, kind, name, ym] = String(r.k).split('|');
        if (kind === 'CAB') ovr.set(`${norm(name)}|${ym}`, num(r.val));
      }
      const data = [];
      for (const k of keys) { const m = await month(db, list, k, mode, budRows, ovr); if (m) data.push(m); }
      let rank = null;
      if (pi >= 0) {
        const names = [...new Set(data.flatMap((m) => m.rows.map((r) => r.bam)))];
        rank = names.map((bam) => {
          const per = data.map((m) => { const r = m.rows.find((x) => x.bam === bam); return { key: m.key, rank: r ? r.rank : m.rows.length + 1, total: r ? r.total : 0 }; });
          const avg = (f) => per.reduce((s, x) => s + x[f], 0) / per.length;
          return { bam, per, avgRank: avg('rank'), total: avg('total') };
        }).sort((x, y) => x.avgRank - y.avgRank || y.total - x.total || x.bam.localeCompare(y.bam));
        rank.forEach((r, i) => { r.rank = i + 1; });
      }
      return { sel, months, periods: PERIODS, data, rank, mine: isPusat(user) || user.jabatan !== 'BAM' ? [] : user.bam_scope || [] };
    },
  },
};
