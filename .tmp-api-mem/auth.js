// ============================================================
// /api/auth  — password-hash authentication for staff and owner
//   POST { role: 'staff' | 'owner', password }  → sets session cookie
//   DELETE                                       → logs out
// ============================================================
import bcrypt from 'bcryptjs';
import { sql, restaurantId, json } from './_db.js';
import { setSession, clearSession, readSession } from './_auth.js';
import { parseBody } from './_http.js';

export default async function handler(req, res) {
  try {
    if (req.method === 'DELETE') {
      clearSession(res);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET') {
      const session = readSession(req);
      return json(res, 200, { signedIn: !!session, role: session?.role || null });
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });

    const body = parseBody(req);
    if (body === null) return json(res, 400, { error: 'bad json' });
    const { role = 'staff', password = '' } = body;
    const dbRole = role === 'owner' ? 'owner' : 'staff';
    const rid = await restaurantId();

    // One row per account; look up by role and compare with bcrypt.
    const rows = await sql`
      select id, password_hash from staff_users
      where restaurant_id = ${rid} and role = ${dbRole} order by id limit 1`;
    const user = rows[0];

    // Constant-ish time: always run a hash comparison.
    const hash = user ? user.password_hash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin';
    const ok = await bcrypt.compare(String(password), hash);

    if (!ok || !user) {
      await new Promise(r => setTimeout(r, 350)); // slow down guessing
      return json(res, 401, { error: 'wrong password' });
    }

    setSession(res, { userId: user.id, role: dbRole, restaurantId: rid });
    return json(res, 200, { ok: true, role: dbRole });
  } catch (err) {
    console.error('auth', err);
    return json(res, 500, { error: 'server error' });
  }
}
