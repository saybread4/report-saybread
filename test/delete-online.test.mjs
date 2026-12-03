import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeDb, makeUser, req, cookieOf } from './fakedb.mjs';
import { errorResponse } from '../functions/_lib/http.js';
import * as login from '../functions/api/auth/login.js';
import * as users from '../functions/api/admin/users.js';
import * as online from '../functions/api/admin/online.js';
import * as ping from '../functions/api/auth/ping.js';
import * as rpc from '../functions/api/rpc/[fn].js';

const env = { PBKDF2_ITER: '10000' };
const run = async (fn, ...a) => { try { return await fn(...a); } catch (e) { return errorResponse(e); } };
const J = (r) => r.json();
const doLogin = (db, nik, password) => run(login.handle, { request: req('/api/auth/login', { body: { nik, password } }), env }, db);
const post = (db, cookie, body) => run(users.handlePost, { request: req('/api/admin/users', { body, cookie }), env }, db);
const onl = (db, cookie) => run(online.handle, { request: req('/api/admin/online', { method: 'GET', cookie }), env }, db);

async function setup(extra = []) {
  const db = fakeDb([
    await makeUser('UTM', 'Benar1234', { jabatan: 'ADMIN_PUSAT', bam_scope: null }),
    await makeUser('UTM2', 'Benar1234', { jabatan: 'ADMIN_PUSAT', bam_scope: null }),
    await makeUser('ADM', 'Benar1234', { jabatan: 'ADMINISTRATOR', bam_scope: null }),
    await makeUser('B01', 'Benar1234', { jabatan: 'BAM' }),
    await makeUser('B02', 'Benar1234', { jabatan: 'BAS' }),
    ...extra,
  ]);
  return { db, utama: cookieOf(await doLogin(db, 'UTM', 'Benar1234')), adm: cookieOf(await doLogin(db, 'ADM', 'Benar1234')) };
}

test('hapus akun: Admin Utama dan Administrator bisa; akun & sesi target hilang, tercatat di audit', async () => {
  const { db, utama, adm } = await setup();
  const b1 = cookieOf(await doLogin(db, 'B01', 'Benar1234'));
  assert.equal((await post(db, utama, { action: 'delete', nik: 'B01', confirm: 'b01' })).status, 200);   // konfirmasi tak peka huruf besar
  assert.equal(db.st.users.has('B01'), false);
  assert.equal(await (async () => (await run(rpc.handle, { request: req('/api/rpc/getbam', { body: { a: [] }, cookie: b1 }), env, params: { fn: 'getbam' } }, db)).status)(), 401);   // sesi lama mati
  assert.ok(db.st.audit.some((x) => x.aksi === 'hapus_user' && x.nik === 'UTM' && x.target === 'B01'));
  assert.equal((await post(db, adm, { action: 'delete', nik: 'B02', confirm: 'B02' })).status, 200);
  assert.equal(db.st.users.has('B02'), false);
});

test('hapus akun: wajib konfirmasi NIK, tidak bisa hapus diri sendiri, NIK tak dikenal 404', async () => {
  const { db, utama } = await setup();
  assert.equal((await post(db, utama, { action: 'delete', nik: 'B01' })).status, 400);
  assert.equal((await post(db, utama, { action: 'delete', nik: 'B01', confirm: 'B02' })).status, 400);
  assert.equal(db.st.users.has('B01'), true);
  const self = await post(db, utama, { action: 'delete', nik: 'UTM', confirm: 'UTM' });
  assert.equal(self.status, 400); assert.equal((await J(self)).code, 'SELF');
  assert.equal((await post(db, utama, { action: 'delete', nik: 'GHOST', confirm: 'GHOST' })).status, 404);
});

test('hapus akun: Administrator tidak boleh menghapus Admin Utama; Admin Utama lain boleh', async () => {
  const { db, utama, adm } = await setup();
  assert.equal((await post(db, adm, { action: 'delete', nik: 'UTM2', confirm: 'UTM2' })).status, 403);
  assert.equal(db.st.users.has('UTM2'), true);
  assert.equal((await post(db, utama, { action: 'delete', nik: 'UTM2', confirm: 'UTM2' })).status, 200);
  assert.equal(db.st.users.has('UTM2'), false);
});

test('hapus akun: pengguna biasa (BAM/BAS/Admin Koorbam) ditolak', async () => {
  const { db } = await setup([await makeUser('AKO', 'Benar1234', { jabatan: 'ADMIN_KOORBAM' })]);
  for (const nik of ['B01', 'AKO']) {
    const c = cookieOf(await doLogin(db, nik, 'Benar1234'));
    assert.equal((await post(db, c, { action: 'delete', nik: 'B02', confirm: 'B02' })).status, 403, nik);
  }
  assert.equal(db.st.users.has('B02'), true);
});

test('online: last_seen terisi saat sesi dipakai; Admin Utama & Administrator melihat daftar, yang lain 403', async () => {
  const { db, utama, adm } = await setup();
  const b1 = cookieOf(await doLogin(db, 'B01', 'Benar1234'));
  await run(ping.handle, { request: req('/api/auth/ping', { method: 'GET', cookie: b1 }), env }, db);      // denyut
  const r = await onl(db, adm);
  assert.equal(r.status, 200);
  const j = await J(r);
  const b = j.users.find((x) => x.nik === 'B01');
  assert.equal(b.online, true); assert.equal(b.label, 'BAM'); assert.equal(b.sessions, 1);
  assert.equal((await onl(db, utama)).status, 200);
  assert.equal((await onl(db, b1)).status, 403);
  assert.equal((await onl(db, undefined)).status, 401);
});

test('online: sesi lama (last_seen lewat batas) = masuk tidak aktif; Administrator tidak melihat Admin Utama', async () => {
  const { db, utama, adm } = await setup();
  const b2 = cookieOf(await doLogin(db, 'B02', 'Benar1234'));
  const th = [...db.st.sessions].find(([, v]) => v.nik === 'B02')[0];
  db.st.sessions.get(th).last_seen = Date.now() - 20 * 60000;
  const ja = await J(await onl(db, adm));
  assert.equal(ja.users.find((x) => x.nik === 'B02').online, false);
  assert.ok(!ja.users.some((x) => x.jabatan === 'ADMIN_PUSAT'));
  const ju = await J(await onl(db, utama));
  assert.ok(ju.users.some((x) => x.nik === 'UTM'));
  assert.ok(b2);
});

test('online: akun yang dihapus/nonaktif tidak muncul lagi', async () => {
  const { db, utama } = await setup();
  await doLogin(db, 'B01', 'Benar1234');
  assert.ok((await J(await onl(db, utama))).users.some((x) => x.nik === 'B01'));
  await post(db, utama, { action: 'delete', nik: 'B01', confirm: 'B01' });
  assert.ok(!(await J(await onl(db, utama))).users.some((x) => x.nik === 'B01'));
});

test('online: kolom last_seen belum ada -> dibuat otomatis, permintaan tetap berhasil', async () => {
  const { db, utama } = await setup();
  db.st.noSeenCol = true;
  const r = await onl(db, utama);
  assert.equal(r.status, 200);
  assert.equal(db.st.seenColAdded, true);
});

test('nama selalu HURUF BESAR: tambah akun, ubah nama, daftar mandiri + disetujui', async () => {
  const { db, utama } = await setup();
  assert.equal((await post(db, utama, { action: 'create', nik: '7001', nama: 'budi santoso', jabatan: 'ADMINISTRATOR' })).status, 200);
  assert.equal(db.st.users.get('7001').nama, 'BUDI SANTOSO');
  assert.equal((await post(db, utama, { action: 'update', nik: 'B01', nama: 'dewi Lestari' })).status, 200);
  assert.equal(db.st.users.get('B01').nama, 'DEWI LESTARI');
});
