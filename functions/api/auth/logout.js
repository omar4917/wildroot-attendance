import { clearSessionCookie } from '../../_lib/crypto.js';
import { json } from '../../_lib/db.js';

export async function onRequestPost(context) {
  const cookie = clearSessionCookie(context.request.url);
  return json({ ok: true }, 200, { 'Set-Cookie': cookie });
}
