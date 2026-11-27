import {
  hmacSha256Hex,
  makeSessionCookie,
  signSession,
  verifyPassword,
} from '../../_lib/crypto.js';
import { errorJson, json, readJsonBody } from '../../_lib/db.js';

export async function onRequestPost(context) {
  const body = await readJsonBody(context.request);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) {
    return errorJson('Password is required', 400);
  }

  const { settings } = context.data;
  const lookupHash = await hmacSha256Hex(settings.password_pepper, password);

  const user = await context.env.DB.prepare(
    'SELECT id, name, role_title, password_hash, is_active FROM users WHERE password_lookup_hash = ?'
  )
    .bind(lookupHash)
    .first();

  if (!user) {
    return errorJson('Invalid password', 401);
  }

  const valid = await verifyPassword(password, user.password_hash);
  if (!valid) {
    return errorJson('Invalid password', 401);
  }

  if (Number(user.is_active) !== 1) {
    return errorJson('Your account is currently inactive. Contact admin.', 403);
  }

  const token = await signSession(
    { role: 'user', id: user.id },
    settings.auth_secret
  );
  const cookie = makeSessionCookie(token, context.request.url);

  return json(
    {
      ok: true,
      auth: {
        role: 'user',
        id: user.id,
        name: user.name,
        role_title: user.role_title,
      },
    },
    200,
    { 'Set-Cookie': cookie }
  );
}
