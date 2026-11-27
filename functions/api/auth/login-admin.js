import {
  makeSessionCookie,
  signSession,
  verifyPassword,
} from '../../_lib/crypto.js';
import { errorJson, json, readJsonBody } from '../../_lib/db.js';

export async function onRequestPost(context) {
  const body = await readJsonBody(context.request);
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!username || !password) {
    return errorJson('Username and password are required', 400);
  }

  const admin = await context.env.DB.prepare(
    'SELECT id, username, display_name, password_hash, is_default_password FROM admins WHERE username = ?'
  )
    .bind(username)
    .first();

  if (!admin) {
    return errorJson('Invalid admin credentials', 401);
  }

  const valid = await verifyPassword(password, admin.password_hash);
  if (!valid) {
    return errorJson('Invalid admin credentials', 401);
  }

  const token = await signSession(
    { role: 'admin', id: admin.id },
    context.data.settings.auth_secret
  );
  const cookie = makeSessionCookie(token, context.request.url);

  return json(
    {
      ok: true,
      auth: {
        role: 'admin',
        id: admin.id,
        username: admin.username,
        name: admin.display_name || admin.username,
        is_default_password: Number(admin.is_default_password) === 1,
      },
    },
    200,
    { 'Set-Cookie': cookie }
  );
}
