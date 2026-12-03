// GET /api/auth/ping  -> denyut dari browser (tiap ~60 dtk selama tab terlihat). Memperbarui "terakhir terlihat"
// lewat requireUser(); isinya sengaja minim. Dipakai daftar "Sedang online" milik Admin Utama / Administrator.
import { getDb } from '../../_lib/db.js';
import { json, errorResponse } from '../../_lib/http.js';
import { requireUser } from '../../_lib/auth.js';

export async function handle({ request }, db) {
  await requireUser(db, request, { allowMustChange: true });
  return json({ ok: true });
}

export async function onRequestGet(ctx) {
  try { return await handle(ctx, await getDb(ctx.env)); } catch (e) { return errorResponse(e); }
}
